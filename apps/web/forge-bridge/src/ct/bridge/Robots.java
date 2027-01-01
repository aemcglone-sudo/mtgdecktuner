package ct.bridge;

import forge.ai.AiPlayDecision;
import forge.ai.ComputerUtilCost;
import forge.ai.PlayerControllerAi;
import forge.game.Game;
import forge.game.GameLogEntryType;
import forge.game.card.Card;
import forge.game.player.Player;
import forge.game.spellability.SpellAbility;
import forge.game.zone.ZoneType;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Plans written by the app's AI, followed by the robots. Forge's own AI decides everything else, and whenever no rule
 * fits; anything unexpected here falls back to Forge (the callers catch exceptions).
 *
 * Planeswalker playbooks (-Dct.walkers=path), one per card, tab-separated lines:
 *   rule  CARD  ABILITY_INDEX  LOYALTY_CHANGE  CONDITION;CONDITION;...   (first matching rule wins, in file order)
 *   rank  CARD  N                                                         (higher is cast first among walkers)
 * Deck plans (-Dct.plans=path), one per robot, keyed by the robot's name (its deck name):
 *   key   PLAYER  CARD  N                          (cast this before Forge's pick when it can; higher first)
 *   hold  PLAYER  CARD  CONDITION;CONDITION;...    (don't cast it on its own turn until these hold)
 *   mull  PLAYER  MIN_LANDS  MAX_LANDS  CARD;CARD  (opening hands: outside the land range, mulligan; in range with
 *                                                   one of the cards, keep; otherwise Forge decides)
 *   threat PLAYER CARD  N                          (how much this card, on PLAYER's battlefield, brings them closer to
 *                                                   winning; every seat, you included as "You")
 * Threat reading: when one opponent is clearly closest to winning, robots attack them where it's safe and aim
 * single-target removal at their biggest threat (focus, aim).
 * Conditions: always, safeAfter, threatened, loyaltyAfterAtLeast:N, loyaltyAtLeast:N, oppCreaturesAtLeast:N,
 * oppCreaturesAtMost:N, oppBiggestPowerAtLeast:N, myCreaturesAtLeast:N, myCreaturesAtMost:N, handAtLeast:N,
 * handAtMost:N, myLifeAtMost:N, oppLifeAtMost:N, walkersAtLeast:N, turnAtLeast:N, landsAtLeast:N. Unknown
 * conditions never match (the walker-only ones are false for deck plans).
 */
final class Robots {
    private Robots() {}

    record Rule(int index, int change, String[] conds, String why) {}

    private static final Map<String, List<Rule>> RULES = new HashMap<>();
    private static final Map<String, Integer> RANK = new HashMap<>();
    record Mull(int min, int max, java.util.Set<String> want) {}
    private static final Map<String, Map<String, Integer>> KEY = new HashMap<>();
    private static final Map<String, Map<String, String[]>> HOLD = new HashMap<>();
    private static final Map<String, Mull> MULL = new HashMap<>();
    private static final Map<String, Map<String, Integer>> THREAT = new HashMap<>();
    /** Focus lines already written to the game log (turn:robot), one per robot per turn. */
    private static final java.util.Set<String> SAID = new java.util.HashSet<>();
    /** Abilities already handed to the AI this turn (turn:card:index), so a play that fails can't loop. */
    private static final java.util.Set<String> TRIED = new java.util.HashSet<>();

    static {
        String path = System.getProperty("ct.walkers");
        if (path != null && !path.isEmpty()) {
            try {
                for (String line : Files.readAllLines(new File(path).toPath(), StandardCharsets.UTF_8)) {
                    String[] f = line.split("\t");
                    if (f.length >= 5 && f[0].equals("rule")) {
                        RULES.computeIfAbsent(f[1], k -> new ArrayList<>()).add(new Rule(Integer.parseInt(f[2]), Integer.parseInt(f[3]), f[4].split(";"), f.length > 5 ? f[5] : ""));
                    } else if (f.length >= 3 && f[0].equals("rank")) {
                        RANK.put(f[1], Integer.parseInt(f[2]));
                    }
                }
            } catch (Exception e) {
                RULES.clear();
                RANK.clear();
            }
        }
        String plans = System.getProperty("ct.plans");
        if (plans != null && !plans.isEmpty()) {
            try {
                for (String line : Files.readAllLines(new File(plans).toPath(), StandardCharsets.UTF_8)) {
                    String[] f = line.split("\t");
                    if (f.length >= 4 && f[0].equals("key")) KEY.computeIfAbsent(f[1], k -> new HashMap<>()).put(f[2], Integer.parseInt(f[3]));
                    else if (f.length >= 4 && f[0].equals("threat")) THREAT.computeIfAbsent(f[1], k -> new HashMap<>()).put(f[2], Integer.parseInt(f[3]));
                    else if (f.length >= 4 && f[0].equals("hold")) HOLD.computeIfAbsent(f[1], k -> new HashMap<>()).put(f[2], f[3].split(";"));
                    else if (f.length >= 4 && f[0].equals("mull"))
                        MULL.put(f[1], new Mull(Integer.parseInt(f[2]), Integer.parseInt(f[3]), new java.util.HashSet<>(java.util.Arrays.asList(f.length > 4 ? f[4].split(";") : new String[0]))));
                }
            } catch (Exception e) {
                KEY.clear();
                HOLD.clear();
                MULL.clear();
                THREAT.clear();
            }
        }
    }

    /**
     * The robot's play: a planeswalker ability from its playbook; else Forge's pick, swapped for a key card the deck
     * plan ranks higher, or for another spell when the plan says to hold Forge's pick. Null passes priority.
     */
    static List<SpellAbility> play(PlayerControllerAi ctl, Player ai, java.util.function.Supplier<List<SpellAbility>> forge) {
        List<SpellAbility> w = choose(ctl, ai);
        if (w != null) return w;
        List<SpellAbility> f = reorder(ctl, ai, forge.get());
        Game game = ai.getGame();
        boolean ownMain = game.getPhaseHandler().isPlayerTurn(ai) && game.getPhaseHandler().getPhase().isMain() && game.getStack().isEmpty();
        Map<String, Integer> keys = KEY.get(ai.getName());
        Map<String, String[]> holds = HOLD.get(ai.getName());
        if (!ownMain) return f;
        if (keys == null && holds == null) return aim(ai, f);
        SpellAbility pick = f == null || f.size() != 1 ? null : f.get(0);
        Card host = pick == null ? null : pick.getHostCard();
        boolean pickIsSpell = pick != null && pick.isSpell() && host != null;
        boolean held = pickIsSpell && holds != null && holds.containsKey(host.getName()) && !holdsAll(holds.get(host.getName()), ai);
        int pickRank = pickIsSpell && keys != null ? keys.getOrDefault(host.getName(), 0) : 0;
        // Only spells are swapped: lands, abilities and passing stay Forge's call (unless its pick is held).
        if (pick != null && !pickIsSpell) return aim(ai, f);
        SpellAbility best = null;
        int bestRank = held ? -1 : pickRank;
        for (Card c : ai.getCardsIn(ZoneType.Hand)) {
            if (c == host) continue;
            if (holds != null && holds.containsKey(c.getName()) && !holdsAll(holds.get(c.getName()), ai)) continue;
            int rank = keys == null ? 0 : keys.getOrDefault(c.getName(), 0);
            if (rank <= bestRank || (rank == 0 && !held)) continue;
            for (SpellAbility sa : c.getSpellAbilities()) {
                if (!sa.isSpell()) continue;
                sa.setActivatingPlayer(ai);
                if (sa.canPlay() && ComputerUtilCost.canPayCost(sa, ai, false) && ctl.getAi().canPlaySa(sa) == AiPlayDecision.WillPlay) {
                    best = sa;
                    bestRank = rank;
                    break;
                }
            }
        }
        if (best != null) return aim(ai, Collections.singletonList(best));
        return held ? null : aim(ai, f);
    }

    /** How close a player is to winning: their board, their threat cards on it, and their hand. */
    static int threat(Player p) {
        if (p.hasLost()) return -1;
        Map<String, Integer> cards = THREAT.get(p.getName());
        int score = p.getCardsIn(ZoneType.Hand).size();
        for (Card c : p.getCardsIn(ZoneType.Battlefield)) {
            if (c.isCreature()) score += Math.max(0, c.getNetPower());
            if (c.isPlaneswalker()) score += 3;
            if (cards != null) score += 2 * cards.getOrDefault(c.getName(), 0);
        }
        return score;
    }

    /** The opponent clearly closest to winning (well ahead of the next one), or null when it's close. */
    static Player leader(Player ai) {
        Player top = null;
        int best = -1, second = -1;
        int alive = 0;
        for (Player o : ai.getOpponents()) {
            if (o.hasLost()) continue;
            alive++;
            int t = threat(o);
            if (t > best) {
                second = best;
                best = t;
                top = o;
            } else if (t > second) second = t;
        }
        if (alive < 2 || top == null) return null;
        return best >= second + 4 && best * 10 >= second * 13 ? top : null;
    }

    private static void say(Player ai, Player leader, String what) {
        Game game = ai.getGame();
        if (!SAID.add(game.getPhaseHandler().getTurn() + ":" + ai.getName())) return;
        game.getGameLog().add(GameLogEntryType.INFORMATION, ai.getName() + " " + what + " " + leader.getName() + ", the player closest to winning.");
    }

    static boolean goadedBy(Card c, Player p) {
        try {
            return c.isGoadedBy(p);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** After Forge declares attacks: attackers sent at another player go at the leader instead, where it's safe. */
    static void focus(Player ai, forge.game.combat.Combat combat) {
        Player leader = leader(ai);
        if (leader == null || combat == null) return;
        int guard = 0;
        for (Card c : leader.getCreaturesInPlay()) if (!c.isTapped()) guard = Math.max(guard, c.getNetPower());
        int moved = 0;
        for (Card a : new ArrayList<>(combat.getAttackers())) {
            Object d = combat.getDefenderByAttacker(a);
            if (!(d instanceof Player) || d == leader) continue;
            // Goad: it must attack someone other than the players who goaded it. Never send it at a goader.
            if (goadedBy(a, leader)) continue;
            // Only where the leader's untapped creatures can't kill it in a block, and it's allowed to attack them.
            if (guard >= a.getNetToughness() || !forge.game.combat.CombatUtil.canAttack(a, leader)) continue;
            combat.removeFromCombat(a);
            combat.addAttacker(a, leader);
            moved++;
        }
        if (moved > 0) say(ai, leader, "attacks");
    }

    /**
     * A single-target removal spell (destroy, exile, bounce) Forge aimed at a player who isn't the leader: aim it at the
     * leader's biggest threat instead, when the spell can target it.
     */
    private static List<SpellAbility> aim(Player ai, List<SpellAbility> f) {
        if (f == null || f.size() != 1) return f;
        SpellAbility sa = f.get(0);
        if (!sa.usesTargeting() || sa.getApi() == null || sa.getTargets().size() != 1) return f;
        String api = sa.getApi().name();
        boolean removal = api.equals("Destroy") || (api.equals("ChangeZone") && String.valueOf(sa.getParam("Origin")).contains("Battlefield"));
        if (!removal) return f;
        Card now = sa.getTargets().getFirstTargetedCard();
        Player leader = leader(ai);
        if (now == null || leader == null || now.getController() == leader || now.getController() == ai) return f;
        Map<String, Integer> cards = THREAT.getOrDefault(leader.getName(), Map.of());
        Card pick = null;
        int pickScore = -1;
        for (Card c : leader.getCardsIn(ZoneType.Battlefield)) {
            if (c.isLand() || !sa.canTarget(c)) continue;
            int score = 10 * cards.getOrDefault(c.getName(), 0) + (c.isCreature() ? Math.max(0, c.getNetPower()) : 0) + (c.isPlaneswalker() ? 5 : 0);
            if (score > pickScore) {
                pick = c;
                pickScore = score;
            }
        }
        if (pick == null || pickScore <= 0) return f;
        sa.resetTargets();
        sa.getTargets().add(pick);
        say(ai, leader, "aims removal at");
        return f;
    }

    /** Mulligan from the deck plan: Boolean.TRUE keep, FALSE mulligan, null let Forge decide. */
    static Boolean keep(Player ai, int cardsToReturn) {
        Mull m = MULL.get(ai.getName());
        if (m == null || cardsToReturn >= 2) return null; // at five cards or fewer, keep what Forge keeps
        int lands = 0;
        boolean want = false;
        for (Card c : ai.getCardsIn(ZoneType.Hand)) {
            if (c.isLand()) lands++;
            if (m.want().contains(c.getName())) want = true;
        }
        if (lands < m.min() || lands > m.max()) return Boolean.FALSE;
        return want ? Boolean.TRUE : null;
    }

    private static boolean holdsAll(String[] conds, Player ai) {
        return holds(new Rule(0, 0, conds, ""), null, ai);
    }

    static boolean active() {
        return !RULES.isEmpty() || !RANK.isEmpty();
    }

    /** The loyalty ability this robot should use right now, or null to let Forge choose. */
    static List<SpellAbility> choose(PlayerControllerAi ctl, Player ai) {
        if (!active()) return null;
        Game game = ai.getGame();
        if (!game.getPhaseHandler().isPlayerTurn(ai) || !game.getPhaseHandler().getPhase().isMain() || !game.getStack().isEmpty()) return null;
        for (Card c : ai.getCardsIn(ZoneType.Battlefield)) {
            if (!c.isPlaneswalker()) continue;
            List<Rule> rules = RULES.getOrDefault(c.getName(), List.of());
            List<SpellAbility> abilities = new ArrayList<>();
            for (SpellAbility sa : c.getSpellAbilities()) if (sa.isPwAbility()) abilities.add(sa);
            for (Rule r : rules) {
                if (r.index() < 0 || r.index() >= abilities.size()) continue;
                if (!holds(r, c, ai)) continue;
                String key = game.getPhaseHandler().getTurn() + ":" + c.getId() + ":" + r.index();
                if (TRIED.contains(key)) continue;
                SpellAbility sa = abilities.get(r.index());
                sa.setActivatingPlayer(ai);
                if (!ready(ctl, ai, sa)) continue;
                TRIED.add(key);
                note(game, ai, c, r.change(), r.why());
                return Collections.singletonList(sa);
            }
            // No rule fits (or no playbook): a walker should still use an ability every turn. Take the first one the
            // playbook doesn't know as a minus (printed first is usually the plus) that can be used now.
            for (int i = 0; i < abilities.size(); i++) {
                final int idx = i;
                Rule known = rules.stream().filter(r -> r.index() == idx).findFirst().orElse(null);
                if (known != null ? known.change() < 0 : i > 0) continue;
                String key = game.getPhaseHandler().getTurn() + ":" + c.getId() + ":" + i;
                if (TRIED.contains(key)) continue;
                SpellAbility sa = abilities.get(i);
                sa.setActivatingPlayer(ai);
                if (!ready(ctl, ai, sa)) continue;
                TRIED.add(key);
                note(game, ai, c, known != null ? known.change() : 0, "its steady ability, nothing better fits now");
                return Collections.singletonList(sa);
            }
        }
        return null;
    }

    /**
     * Can be used now. Forge's AI looks at it first either way, which also lets it set up the choices it makes for an
     * ability; a targeted ability needs that look to pick a target, and is skipped when there's no good one.
     */
    private static boolean ready(PlayerControllerAi ctl, Player ai, SpellAbility sa) {
        if (!sa.canPlay() || !ComputerUtilCost.canPayCost(sa, ai, false)) return false;
        AiPlayDecision d = ctl.getAi().canPlaySa(sa);
        return !sa.usesTargeting() || d == AiPlayDecision.WillPlay;
    }

    /** When Forge chose to cast a planeswalker, cast the one the playbook ranks higher instead, if it can. */
    static List<SpellAbility> reorder(PlayerControllerAi ctl, Player ai, List<SpellAbility> forge) {
        if (RANK.isEmpty() || forge == null || forge.size() != 1) return forge;
        SpellAbility pick = forge.get(0);
        Card host = pick.getHostCard();
        if (host == null || !pick.isSpell() || !host.isPlaneswalker()) return forge;
        int best = RANK.getOrDefault(host.getName(), 0);
        SpellAbility better = null;
        for (Card c : ai.getCardsIn(ZoneType.Hand)) {
            if (!c.isPlaneswalker() || c == host) continue;
            int rank = RANK.getOrDefault(c.getName(), 0);
            if (rank <= best) continue;
            for (SpellAbility sa : c.getSpellAbilities()) {
                if (!sa.isSpell()) continue;
                sa.setActivatingPlayer(ai);
                if (sa.canPlay() && ComputerUtilCost.canPayCost(sa, ai, false) && ctl.getAi().canPlaySa(sa) == AiPlayDecision.WillPlay) {
                    better = sa;
                    best = rank;
                    break;
                }
            }
        }
        return better == null ? forge : Collections.singletonList(better);
    }

    private static boolean holds(Rule r, Card walker, Player ai) {
        int loyalty = walker == null ? 0 : walker.getCurrentLoyalty();
        int after = loyalty + r.change();
        int oppCreatures = 0, biggest = 0, attack = 0;
        int lowestOppLife = Integer.MAX_VALUE;
        for (Player o : ai.getOpponents()) {
            if (o.hasLost()) continue;
            int sum = 0;
            for (Card c : o.getCreaturesInPlay()) {
                oppCreatures++;
                sum += Math.max(0, c.getNetPower());
                biggest = Math.max(biggest, c.getNetPower());
            }
            attack = Math.max(attack, sum);
            lowestOppLife = Math.min(lowestOppLife, o.getLife());
        }
        int mine = ai.getCreaturesInPlay().size();
        int hand = ai.getCardsIn(ZoneType.Hand).size();
        int walkers = 0, lands = 0;
        for (Card c : ai.getCardsIn(ZoneType.Battlefield)) {
            if (c.isPlaneswalker()) walkers++;
            if (c.isLand()) lands++;
        }
        int turn = ai.getGame().getPhaseHandler().getTurn();
        boolean isWalker = walker != null;
        for (String cond : r.conds()) {
            String[] kv = cond.trim().split(":");
            String k = kv[0];
            int n = 0;
            if (kv.length > 1) {
                try {
                    n = Integer.parseInt(kv[1].trim());
                } catch (NumberFormatException e) {
                    return false;
                }
            }
            boolean ok = switch (k) {
                case "always", "" -> true;
                // The strongest single opponent's attack (all their creatures' power) can't finish it after this.
                case "safeAfter" -> isWalker && after > attack;
                case "threatened" -> isWalker && loyalty <= attack;
                case "loyaltyAfterAtLeast" -> isWalker && after >= n;
                case "loyaltyAtLeast" -> isWalker && loyalty >= n;
                // Turns count every player's turn (Forge's turn number); the plan writer is told so.
                case "turnAtLeast" -> turn >= n;
                case "landsAtLeast" -> lands >= n;
                case "oppCreaturesAtLeast" -> oppCreatures >= n;
                case "oppCreaturesAtMost" -> oppCreatures <= n;
                case "oppBiggestPowerAtLeast" -> biggest >= n;
                case "myCreaturesAtLeast" -> mine >= n;
                case "myCreaturesAtMost" -> mine <= n;
                case "handAtLeast" -> hand >= n;
                case "handAtMost" -> hand <= n;
                case "myLifeAtMost" -> ai.getLife() <= n;
                case "oppLifeAtMost" -> lowestOppLife <= n;
                case "walkersAtLeast" -> walkers >= n;
                default -> false;
            };
            if (!ok) return false;
        }
        return !isWalker || after >= 0;
    }

    /** One game-log line per walker activation the plan chose, with the reason, so you can learn from it. */
    private static void note(Game game, Player ai, Card c, int change, String why) {
        String ability = change > 0 ? "+" + change : change == 0 ? "its 0 ability" : String.valueOf(change);
        game.getGameLog().add(GameLogEntryType.INFORMATION, ai.getName() + "'s " + c.getName() + " uses " + (change == 0 && why.startsWith("its steady") ? "an ability" : ability) + (why.isEmpty() ? "" : ": " + why) + ".");
    }
}
