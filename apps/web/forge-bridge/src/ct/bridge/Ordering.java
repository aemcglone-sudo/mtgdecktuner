// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import java.util.ArrayList;
import java.util.List;

/**
 * Forge's "order these" dialog (IGuiGame.order) works like its desktop window: two lists, the items still to
 * order (source) and the items already in order (destination), and the answer is the destination list. Without
 * Forge in it, so it can be tested on its own.
 */
final class Ordering {
    private Ordering() {
    }

    /**
     * Everything there is to order: what is already in order first, then the rest. Forge fills the destination
     * itself when it reorders: the second time the same simultaneous triggers come up, it offers your last order
     * with nothing left in the source list (PlayerControllerHuman.orderSimultaneousSa). Looking at the source alone
     * turned that into an empty answer, and Forge put none of those triggers on the stack.
     */
    static <T> List<T> items(List<T> source, List<T> destination) {
        List<T> out = new ArrayList<>();
        if (destination != null) for (T x : destination) if (!out.contains(x)) out.add(x);
        if (source != null) for (T x : source) if (!out.contains(x)) out.add(x);
        return out;
    }

    /** The answer ("2,0,1": indexes into items, first first), then anything it left out, in the order offered. */
    static <T> List<T> apply(List<T> items, String answer) {
        List<T> out = new ArrayList<>();
        for (int i : indexes(answer)) if (i >= 0 && i < items.size() && !out.contains(items.get(i))) out.add(items.get(i));
        for (T x : items) if (!out.contains(x)) out.add(x);
        return out;
    }

    static List<Integer> indexes(String v) {
        List<Integer> out = new ArrayList<>();
        if (v == null || v.isBlank()) return out;
        for (String p : v.split(",")) {
            try {
                out.add(Integer.parseInt(p.trim()));
            } catch (NumberFormatException ignored) {
                // not an index
            }
        }
        return out;
    }
}
