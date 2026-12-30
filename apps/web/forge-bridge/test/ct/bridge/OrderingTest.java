// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import java.util.List;

/** Checks for Ordering, run by apps/web/test/bridgeOrdering.test.ts (no Forge needed). Prints "ok" or fails. */
public final class OrderingTest {
    private static void check(Object got, Object want, String what) {
        if (!got.equals(want)) throw new AssertionError(what + ": got " + got + ", want " + want);
    }

    public static void main(String[] args) {
        List<String> triggers = List.of("Locutus", "Node", "Integrant", "Token");

        // First time: everything is in the source list.
        check(Ordering.items(triggers, List.of()), triggers, "first order offers every trigger");
        check(Ordering.items(triggers, null), triggers, "a missing destination list is empty");

        // Second time the same triggers come up, Forge offers your last order with nothing left in the source list.
        // That must still offer (and return) every trigger, not none.
        List<String> reorder = Ordering.items(List.of(), triggers);
        check(reorder, triggers, "a remembered order offers every trigger");
        check(Ordering.apply(reorder, "3,2,1,0"), List.of("Token", "Integrant", "Node", "Locutus"), "reordered");
        check(Ordering.apply(reorder, ""), triggers, "no answer keeps the remembered order");

        // Both lists: what is already ordered comes first, nothing twice.
        check(Ordering.items(List.of("C", "A"), List.of("A", "B")), List.of("A", "B", "C"), "both lists");

        // Answers: bad, repeated or out-of-range indexes are ignored, and nothing is dropped.
        check(Ordering.apply(triggers, "1, x,1,9,-1"), List.of("Node", "Locutus", "Integrant", "Token"), "messy answer");
        check(Ordering.apply(List.of(), "0"), List.of(), "nothing to order");
        System.out.println("ok");
    }
}
