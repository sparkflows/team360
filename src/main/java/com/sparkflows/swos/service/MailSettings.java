package com.sparkflows.swos.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Component;

import java.util.Properties;

/** The mail server from swos.mail.* (see docs/email-notifications.md). Email is off while swos.mail.host is empty. */
@Component
public class MailSettings {

    private final String host, from, fromName, appUrl;
    private final int delaySeconds, retrySeconds;
    private final JavaMailSenderImpl sender = new JavaMailSenderImpl();

    public MailSettings(@Value("${swos.mail.host:}") String host, @Value("${swos.mail.port:587}") int port,
                        @Value("${swos.mail.username:}") String username, @Value("${swos.mail.password:}") String password,
                        @Value("${swos.mail.from:}") String from, @Value("${swos.mail.from-name:NexusOps}") String fromName,
                        @Value("${swos.mail.starttls:true}") boolean starttls, @Value("${swos.app-url:http://localhost:4200}") String appUrl,
                        @Value("${swos.mail.delay-seconds:60}") int delaySeconds, @Value("${swos.mail.retry-seconds:300}") int retrySeconds) {
        this.host = host.strip();
        this.from = from.isBlank() ? username.strip() : from.strip();
        this.fromName = fromName.strip();
        this.appUrl = appUrl.strip().replaceAll("/+$", "");
        this.delaySeconds = delaySeconds;
        this.retrySeconds = retrySeconds;
        if (enabled() && !isAddress(this.from)) throw new IllegalStateException("Set MAIL_FROM to the address emails are sent from");
        sender.setHost(this.host);
        sender.setPort(port);
        sender.setDefaultEncoding("UTF-8");
        Properties p = sender.getJavaMailProperties();
        if (!username.isBlank()) {
            sender.setUsername(username.strip());
            sender.setPassword(password);
            p.put("mail.smtp.auth", "true");
        }
        if (port == 465) p.put("mail.smtp.ssl.enable", "true");
        else if (starttls) {   // refuse to send the password or mail unencrypted
            p.put("mail.smtp.starttls.enable", "true");
            p.put("mail.smtp.starttls.required", "true");
        }
        p.put("mail.smtp.ssl.checkserveridentity", "true");
        for (String t : new String[]{"connectiontimeout", "timeout", "writetimeout"}) p.put("mail.smtp." + t, "10000");
    }

    public boolean enabled() { return !host.isEmpty(); }
    public String host() { return host; }
    public String from() { return from; }
    public String fromName() { return fromName; }
    public String appUrl() { return appUrl; }
    /** Wait before emailing, so what's read, withdrawn or followed by more in the meantime isn't sent on its own. */
    public int delaySeconds() { return delaySeconds; }
    public int retrySeconds() { return retrySeconds; }
    JavaMailSenderImpl sender() { return sender; }

    /** Logins may be plain usernames, which can't get mail. */
    public static boolean isAddress(String s) { return s != null && s.strip().matches("[^\\s@<>,;]+@[^\\s@<>,;]+\\.[^\\s@<>,;]+"); }
}
