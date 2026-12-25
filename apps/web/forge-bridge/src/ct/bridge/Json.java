// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import java.util.Collection;
import java.util.Map;

/** Minimal JSON writer, so the bridge depends on nothing beyond Forge itself. */
final class Json {
    private Json() {}

    static String str(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    /** Write a value: null, String, Number, Boolean, Map (string keys), Collection, or arrays of those. */
    static String of(Object v) {
        if (v == null) return "null";
        if (v instanceof String s) return str(s);
        if (v instanceof Number || v instanceof Boolean) return v.toString();
        if (v instanceof Map<?, ?> m) {
            StringBuilder b = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (e.getValue() == null) continue;
                if (!first) b.append(',');
                first = false;
                b.append(str(String.valueOf(e.getKey()))).append(':').append(of(e.getValue()));
            }
            return b.append('}').toString();
        }
        if (v instanceof Collection<?> c) {
            StringBuilder b = new StringBuilder("[");
            boolean first = true;
            for (Object x : c) {
                if (!first) b.append(',');
                first = false;
                b.append(of(x));
            }
            return b.append(']').toString();
        }
        return str(v.toString());
    }
}
