package com.sparkflows.swos.service;

import java.util.regex.Pattern;

/** Comments are Markdown; where one is quoted as plain text, an attached image reads "[image]" instead of its link. */
final class CommentText {
    private static final Pattern IMAGE = Pattern.compile("!\\[[^\\]]*]\\(attachment:[^)\\s]*\\)");

    private CommentText() {}

    static String plain(String body) { return body == null ? null : IMAGE.matcher(body).replaceAll("[image]"); }

    /** For activity entries. */
    static String preview(String body) {
        String t = plain(body);
        return t.length() > 120 ? t.substring(0, 117) + "..." : t;
    }
}
