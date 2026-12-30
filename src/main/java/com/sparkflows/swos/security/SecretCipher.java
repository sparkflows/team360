package com.sparkflows.swos.security;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * Encrypts secrets (AI provider API keys) at rest with AES-256-GCM. The key comes from swos.secrets.key /
 * SWOS_SECRET_KEY (base64, 32 bytes); if neither is set, one is generated once into ~/.swos/secret.key (owner-only
 * permissions) so the database alone never holds usable keys. Losing that key makes stored secrets unreadable:
 * they'd have to be re-entered.
 */
@Component
@Slf4j
public class SecretCipher {

    private static final int IV_BYTES = 12, TAG_BITS = 128;
    private final SecureRandom random = new SecureRandom();
    private final SecretKeySpec key;

    public SecretCipher(@Value("${swos.secrets.key:${SWOS_SECRET_KEY:}}") String configured) {
        this.key = new SecretKeySpec(loadKey(configured), "AES");
    }

    public String encrypt(String plain) {
        try {
            byte[] iv = new byte[IV_BYTES];
            random.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(ByteBuffer.allocate(iv.length + ct.length).put(iv).put(ct).array());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not encrypt secret", e);
        }
    }

    /** Throws IllegalStateException if the value can't be decrypted with the current key. */
    public String decrypt(String stored) {
        try {
            byte[] all = Base64.getDecoder().decode(stored);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, all, 0, IV_BYTES));
            return new String(c.doFinal(all, IV_BYTES, all.length - IV_BYTES), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new IllegalStateException("Stored secret can't be decrypted with the current secrets key", e);
        }
    }

    private static byte[] loadKey(String configured) {
        if (configured != null && !configured.isBlank()) {
            byte[] k = Base64.getDecoder().decode(configured.strip());
            if (k.length != 32) throw new IllegalStateException("swos.secrets.key must be 32 bytes, base64-encoded");
            return k;
        }
        Path file = Paths.get(System.getProperty("user.home"), ".swos", "secret.key");
        try {
            if (Files.exists(file)) {
                byte[] k = Base64.getDecoder().decode(Files.readString(file).strip());
                if (k.length == 32) return k;
                throw new IllegalStateException(file + " doesn't hold a 32-byte base64 key");
            }
            byte[] k = new byte[32];
            new SecureRandom().nextBytes(k);
            Files.createDirectories(file.getParent());
            Files.writeString(file, Base64.getEncoder().encodeToString(k), StandardOpenOption.CREATE_NEW);
            try { Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------")); }
            catch (UnsupportedOperationException ignored) { /* non-POSIX filesystem */ }
            log.warn("No swos.secrets.key configured; generated {} to encrypt stored secrets. Back it up.", file);
            return k;
        } catch (IOException e) {
            throw new IllegalStateException("Couldn't read or create " + file + "; set swos.secrets.key instead", e);
        }
    }
}
