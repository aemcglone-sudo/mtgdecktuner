// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import com.google.common.eventbus.Subscribe;
import forge.deck.Deck;
import forge.deck.io.DeckSerializer;
import forge.game.Game;
import forge.game.GameLogEntry;
import forge.game.GameLogEntryType;
import forge.game.GameRules;
import forge.game.GameType;
import forge.game.Match;
import forge.game.card.Card;
import forge.game.keyword.Keyword;
import forge.game.event.GameEvent;
import forge.game.event.GameEventAddLog;
import forge.game.event.GameEventAttackersDeclared;
import forge.game.event.GameEventBlockersDeclared;
import forge.game.event.GameEventCardChangeZone;
import forge.game.event.GameEventGameFinished;
import forge.game.event.GameEventPlayerLivesChanged;
import forge.game.event.GameEventSpellAbilityCast;
import forge.game.event.GameEventSpellResolved;
import forge.game.event.GameEventTurnBegan;
import forge.game.event.GameEventTurnPhase;
import forge.game.player.Player;
import forge.game.player.RegisteredPlayer;
import forge.game.spellability.SpellAbilityStackInstance;
import forge.game.zone.ZoneType;
import forge.gui.GuiBase;
import forge.model.FModel;
import forge.player.GamePlayerUtil;
import forge.screens.home.sanctioned.ConstructedGameMenu;
import forge.util.MyRandom;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * PodLab bridge, phase 1: plays a Commander game between Forge AI players and streams the
 * table as JSON lines ("CT>{...}") on stdout so the app can draw it. Commands on stdin, one per line:
 * "speed <ms>", "pause", "resume", "stop".
 *
 * Usage: java -cp forge.jar:bridge ct.bridge.Spectate <delayMs> <seed|-> <deck.dck> <deck.dck> [...]
 */
public final class Spectate {
    private static volatile int delayMs = 600;
    private static volatile boolean paused = false;
    private static volatile boolean stopped = false;
    private static final PrintStream OUT = System.out;
    private static final Object LOCK = new Object();
    private static long lastEmit = 0;
    /** Set when someone plays a seat (Play): only that player's hand is shown; others show a count. */
    static volatile Integer viewer = null;

    static void setPaused(boolean on) {
        paused = on;
    }

    static void setDelay(int ms) {
        delayMs = ms;
    }

    public static void main(String[] args) throws Exception {
        if (System.getProperty("java.awt.headless") == null) System.setProperty("java.awt.headless", "true");
        // Forge prints a lot while loading; keep stdout for our protocol only.
        System.setOut(new PrintStream(System.err, true));
        if (args.length < 4) {
            emit(Map.of("type", "error", "message", "usage: <delayMs> <seed|-> <deck.dck> <deck.dck> [...]"));
            System.exit(2);
        }
        delayMs = Integer.parseInt(args[0]);
        if (!"-".equals(args[1])) MyRandom.setRandom(new Random(Long.parseLong(args[1])));

        emit(Map.of("type", "status", "message", "Loading Forge's card database"));
        GuiBase.setInterface(new forge.GuiDesktop());
        FModel.initialize(null, null);
        silence();

        List<RegisteredPlayer> players = new ArrayList<>();
        for (int i = 2; i < args.length; i++) {
            Deck d = DeckSerializer.fromFile(new File(args[i]));
            if (d == null) {
                emit(Map.of("type", "error", "message", "Could not load deck " + args[i]));
                System.exit(3);
            }
            RegisteredPlayer rp = RegisteredPlayer.forCommander(d);
            rp.setPlayer(GamePlayerUtil.createAiPlayer(d.getName(), i - 2));
            players.add(rp);
        }
        GameRules rules = new GameRules(GameType.Commander);
        rules.setAppliedVariants(EnumSet.of(GameType.Commander));
        Match match = new Match(rules, players, "PodLab");
        Game game = match.createGame();
        game.setNoGUIUser();
        game.subscribeToEvents(new Listener(game));

        Thread input = new Thread(Spectate::readCommands, "ct-commands");
        input.setDaemon(true);
        input.start();

        emit(Map.of("type", "status", "message", "Game starting"));
        try {
            match.startGame(game);
        } catch (Throwable t) {
            if (!stopped) emit(Map.of("type", "error", "message", "Forge stopped: " + t));
        }
        snapshot(game, "end", true);
        Map<String, Object> end = new LinkedHashMap<>();
        end.put("type", "finished");
        end.put("winner", game.getOutcome() != null && !game.getOutcome().isDraw() && game.getOutcome().getWinningLobbyPlayer() != null
                ? game.getOutcome().getWinningLobbyPlayer().getName() : null);
        emit(end);
        System.exit(0);
    }

    private static void readCommands() {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(System.in))) {
            String line;
            while ((line = r.readLine()) != null) {
                line = line.trim();
                if (line.startsWith("speed ")) delayMs = Math.max(0, Integer.parseInt(line.substring(6).trim()));
                else if (line.equals("pause")) paused = true;
                else if (line.equals("resume")) paused = false;
                else if (line.equals("stop")) {
                    stopped = true;
                    System.exit(0);
                }
            }
        } catch (Exception ignored) {
            // stdin closed: the app went away, so stop too
        }
        System.exit(0);
    }

    /**
     * No music or sound effects: games run in the browser, so Forge's desktop sounds would only play out
     * of nowhere. The preferences change in memory only (never saved), so Forge's own window keeps yours.
     */
    static void silence() {
        try {
            var prefs = FModel.getPreferences();
            prefs.setPref(forge.localinstance.properties.ForgePreferences.FPref.UI_ENABLE_SOUNDS, false);
            prefs.setPref(forge.localinstance.properties.ForgePreferences.FPref.UI_ENABLE_MUSIC, false);
            forge.sound.SoundSystem.instance.stopBackgroundMusic();
        } catch (Throwable ignored) {
            // an older Forge without these settings: nothing to silence
        }
    }

    /** When the bridge last sent anything, and whether the last prompt only said "Waiting for …" (a robot's move). */
    static volatile long lastActivity = System.currentTimeMillis();
    static volatile boolean waitingOnRobot = false;
    static boolean isPaused() { return paused; }

    static void emit(Map<String, Object> msg) {
        lastActivity = System.currentTimeMillis();
        if ("prompt".equals(msg.get("type"))) waitingOnRobot = String.valueOf(msg.get("message")).startsWith("Waiting for");
        synchronized (LOCK) {
            OUT.println("CT>" + Json.of(msg));
            OUT.flush();
        }
    }

    /** Runs on the game thread (Guava's EventBus delivers synchronously), so sleeping here paces the game. */
    static void pace(int factor) {
        try {
            long end = System.currentTimeMillis() + (long) delayMs * factor;
            while (paused || System.currentTimeMillis() < end) {
                if (stopped) return;
                Thread.sleep(paused ? 100 : Math.max(1, Math.min(100, end - System.currentTimeMillis())));
            }
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    /** "Essence Channeler gets a +1/+1 counter (now 3)", "You get 2 rad counters (now 2)". */
    private static final java.util.Set<Integer> lossNoted = new java.util.HashSet<>();

    /** One line per player who just lost: how (life, commander damage, poison, an empty library, a card, conceding). */
    static void noteLosses(Game game) {
        for (Player p : game.getRegisteredPlayers()) {
            if (!p.hasLost() || !lossNoted.add(p.getId())) continue;
            var out = p.getOutcome();
            var why = out == null || out.lossState == null ? null : out.lossState;
            String how;
            if (why == forge.game.player.GameLossReason.CommanderDamage) {
                String from = "a commander";
                int most = 0;
                for (var e : p.getCommanderDamage()) if (e.getValue() > most) { most = e.getValue(); from = e.getKey().getName(); }
                how = "took " + most + " combat damage from " + from + " (21 from one commander is lethal)";
            } else if (why == forge.game.player.GameLossReason.LifeReachedZero) how = "life reached " + p.getLife();
            else if (why == forge.game.player.GameLossReason.Poisoned) how = "has " + p.getPoisonCounters() + " poison counters";
            else if (why == forge.game.player.GameLossReason.Milled) how = "had to draw from an empty library";
            else if (why == forge.game.player.GameLossReason.SpellEffect) how = "lost to " + (out.loseConditionSpell == null ? "a card's effect" : out.loseConditionSpell);
            else if (why == forge.game.player.GameLossReason.Conceded) how = "conceded";
            else how = why == null ? "is out of the game" : why.toString();
            game.getGameLog().add(GameLogEntryType.GAME_OUTCOME, p.getName() + " lost the game: " + how + ".");
        }
    }

    private static final java.util.Set<String> taxNoted = new java.util.HashSet<>();

    /** After attackers are declared: what each player paid to attack someone with an attack tax in play. */
    static void noteAttackTaxes(Game game) {
        var combat = game.getCombat();
        if (combat == null) return;
        int turn = game.getPhaseHandler().getTurn();
        Map<forge.game.GameEntity, List<Card>> byDefender = new LinkedHashMap<>();
        for (Card a : combat.getAttackers()) {
            var d = combat.getDefenderByAttacker(a);
            if (d != null && taxNoted.add(turn + ":" + a.getId())) byDefender.computeIfAbsent(d, k -> new ArrayList<>()).add(a);
        }
        for (var e : byDefender.entrySet()) {
            int total = 0;
            boolean allMana = true;
            String each = null;
            int taxed = 0;
            for (Card a : e.getValue()) {
                var cost = forge.game.combat.CombatUtil.getAttackCost(game, a, e.getKey());
                if (cost == null || cost.isFree()) continue;
                taxed++;
                each = cost.toSimpleString();
                if (cost.isOnlyManaCost()) total += cost.getTotalMana().getCMC();
                else allMana = false;
            }
            if (taxed == 0) continue;
            // The cards asking for it: attack taxes on the battlefield (Ghostly Prison, Propaganda, Sphere of Safety…).
            List<String> sources = new ArrayList<>();
            Player defending = e.getKey() instanceof Player pl0 ? pl0 : e.getKey() instanceof Card pw ? pw.getController() : null;
            for (Card c : game.getCardsIn(ZoneType.Battlefield))
                if (defending == null || c.getController() == defending)
                    for (var st : c.getStaticAbilities())
                        if (st.checkMode(forge.game.staticability.StaticAbilityMode.CantAttackUnless) && !sources.contains(c.getName())) sources.add(c.getName());
            String who = combat.getAttackingPlayer() == null ? "The attacker" : combat.getAttackingPlayer().getName();
            String target = e.getKey() instanceof Player pl ? pl.getName() : e.getKey().getName();
            String paid = allMana ? "{" + total + "}" : each + " for each";
            game.getGameLog().add(GameLogEntryType.COMBAT, who + " paid " + paid + " to attack " + target + " with " + taxed + (taxed == 1 ? " creature" : " creatures")
                    + (sources.isEmpty() ? "" : " (" + String.join(", ", sources) + ")") + ".");
        }
    }

    static String counterLine(String who, forge.game.card.CounterType type, int from, int to) {
        int d = to - from;
        String name = type.getName();
        String n = Math.abs(d) == 1 ? "a " + name + " counter" : Math.abs(d) + " " + name + " counters";
        return who + (d > 0 ? " gets " : " loses ") + n + " (now " + to + ")";
    }

    public static final class Listener {
        private final Game game;

        Listener(Game game) {
            this.game = game;
        }

        @Subscribe
        public void on(GameEvent ev) {
            try {
                if (ev instanceof GameEventAddLog) return; // the log is read from the game itself in snapshot()
                // Undo rewound the game: send the whole table again (its "done" event carries false).
                if (ev instanceof forge.game.event.GameEventSnapshotRestored) {
                    snapshot(game, "undo", true);
                    return;
                }
                // Attack taxes (Ghostly Prison, Propaganda) are paid as mana, which the log leaves out: say what was paid.
                if (ev instanceof GameEventAttackersDeclared) noteAttackTaxes(game);
                // Forge's log doesn't say why a player is out: write it in, with the totals that did it.
                noteLosses(game);
                // Forge doesn't log counters: write them into its game log, so the log says what each trigger did.
                if (ev instanceof forge.game.event.GameEventCardCounters cc && cc.newValue() != cc.oldValue()) {
                    game.getGameLog().add(forge.game.GameLogEntryType.INFORMATION, counterLine(cc.card().getName(), cc.type(), cc.oldValue(), cc.newValue()));
                }
                if (ev instanceof forge.game.event.GameEventPlayerCounters pc && pc.amount() != 0) {
                    game.getGameLog().add(forge.game.GameLogEntryType.INFORMATION, counterLine(pc.receiver().getName(), pc.type(), pc.oldValue(), pc.oldValue() + pc.amount()));
                }
                int factor = ev instanceof GameEventSpellAbilityCast || ev instanceof GameEventAttackersDeclared ? 2
                        : ev instanceof GameEventTurnPhase || ev instanceof GameEventSpellResolved || ev instanceof GameEventBlockersDeclared
                        || ev instanceof GameEventTurnBegan ? 1 : 0;
                boolean interesting = factor > 0 || ev instanceof GameEventCardChangeZone || ev instanceof GameEventPlayerLivesChanged
                        || ev instanceof forge.game.event.GameEventCardCounters || ev instanceof forge.game.event.GameEventPlayerCounters
                        || ev instanceof GameEventGameFinished;
                if (!interesting) return;
                snapshot(game, ev.getClass().getSimpleName().replace("GameEvent", ""), factor > 0);
                // Pace the AI players so you can follow; never slow down your own actions.
                var pp = game.getPhaseHandler().getPriorityPlayer();
                if (factor > 0 && (viewer == null || pp == null || pp.getId() != viewer)) pace(factor);
            } catch (Throwable t) {
                emit(Map.of("type", "warning", "message", "snapshot failed: " + t));
            }
        }
    }

    private static volatile Game current;
    private static volatile boolean stale = false;

    /** Send the table if an update was skipped by the throttle; called before the human is asked anything. */
    /** A fresh snapshot now (combat changes during declare attackers/blockers fire no game event). */
    static void refresh() {
        Game g = current;
        if (g == null) return;
        try {
            snapshot(g, "combat", true);
        } catch (Throwable t) {
            emit(Map.of("type", "warning", "message", "snapshot failed: " + t));
        }
    }

    static void flush() {
        Game g = current;
        if (!stale || g == null) return;
        try {
            snapshot(g, "settled", true);
        } catch (Throwable t) {
            emit(Map.of("type", "warning", "message", "snapshot failed: " + t));
        }
    }

    /** The whole table: players, zones, battlefield, stack, phase. Spectators see every hand. */
    static void snapshot(Game game, String cause, boolean force) {
        long now = System.currentTimeMillis();
        current = game;
        if (!force && now - lastEmit < 80) {
            stale = true; // sent later by flush(), so a burst (a mulligan's seven draws) isn't left half-shown
            return;
        }
        stale = false;
        lastEmit = now;
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "state");
        s.put("cause", cause);
        var ph = game.getPhaseHandler();
        s.put("turn", ph.getTurn());
        s.put("phase", ph.getPhase() == null ? null : ph.getPhase().nameForUi);
        s.put("activePlayer", ph.getPlayerTurn() == null ? null : ph.getPlayerTurn().getId());
        s.put("priorityPlayer", ph.getPriorityPlayer() == null ? null : ph.getPriorityPlayer().getId());

        List<Object> ps = new ArrayList<>();
        for (Player p : game.getRegisteredPlayers()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.getId());
            m.put("name", p.getName());
            m.put("life", p.getLife());
            m.put("poison", p.getPoisonCounters());
            // Other counters on the player: rad, energy, experience, tickets…
            Map<String, Object> pc = new LinkedHashMap<>();
            for (var e : p.getCounters().entrySet()) if (e.getCount() > 0 && !"POISON".equalsIgnoreCase(String.valueOf(e.getElement()))) pc.put(String.valueOf(e.getElement()), e.getCount());
            if (!pc.isEmpty()) m.put("counters", pc);
            m.put("lost", p.hasLost());
            m.put("library", p.getCardsIn(ZoneType.Library).size());
            boolean seen = viewer == null || viewer == p.getId();
            m.put("hand", seen ? cards(p.getCardsIn(ZoneType.Hand)) : new ArrayList<>());
            m.put("handCount", p.getCardsIn(ZoneType.Hand).size());
            if (viewer != null && viewer == p.getId()) {
                Map<String, Object> pool = new LinkedHashMap<>();
                String[] keys = { "W", "U", "B", "R", "G", "C" };
                byte[] colors = { forge.card.MagicColor.WHITE, forge.card.MagicColor.BLUE, forge.card.MagicColor.BLACK, forge.card.MagicColor.RED, forge.card.MagicColor.GREEN, forge.card.MagicColor.COLORLESS };
                for (int k = 0; k < keys.length; k++) {
                    int n = p.getManaPool().getAmountOfColor(colors[k]);
                    if (n > 0) pool.put(keys[k], n);
                }
                m.put("manaPool", pool);
                // Land plays this turn (Azusa, Exploration and friends raise the maximum).
                m.put("landsPlayed", p.getLandsPlayedThisTurn());
                m.put("maxLandPlays", p.getMaxLandPlaysInfinite() ? 99 : p.getMaxLandPlays());
                // The top of your library when an effect lets you look at it (Muad'Dib, Future Sight, Courser of Kruphix).
                var lib = p.getCardsIn(ZoneType.Library);
                if (!lib.isEmpty() && lib.get(0).mayPlayerLook(p)) {
                    List<Object> top = cards(List.of(lib.get(0)));
                    if (!top.isEmpty()) m.put("libraryTop", top.get(0));
                }
            }
            // Card types among the graveyard's cards, for delirium.
            java.util.TreeSet<String> gyTypes = new java.util.TreeSet<>();
            for (Card c : p.getCardsIn(ZoneType.Graveyard)) for (var t : c.getType().getCoreTypes()) gyTypes.add(t.name());
            m.put("graveyardTypes", new ArrayList<>(gyTypes));
            m.put("graveyard", cards(p.getCardsIn(ZoneType.Graveyard)));
            m.put("exile", cards(p.getCardsIn(ZoneType.Exile)));
            m.put("command", cards(p.getCardsIn(ZoneType.Command)));
            m.put("battlefield", cards(p.getCardsIn(ZoneType.Battlefield)));
            List<Object> cd = new ArrayList<>();
            for (Map.Entry<Card, Integer> e : p.getCommanderDamage()) {
                cd.add(Map.of("from", e.getKey().getName(), "fromPlayer", e.getKey().getOwner().getId(), "amount", e.getValue()));
            }
            m.put("commanderDamage", cd);
            List<Object> casts = new ArrayList<>();
            for (Card c : p.getCommanders()) casts.add(Map.of("name", c.getName(), "casts", p.getCommanderCast(c)));
            m.put("commanders", casts);
            ps.add(m);
        }
        s.put("players", ps);

        List<Object> stack = new ArrayList<>();
        for (SpellAbilityStackInstance si : game.getStack()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("card", si.getSourceCard() == null ? null : si.getSourceCard().getName());
            m.put("id", si.getSourceCard() == null ? null : si.getSourceCard().getId());
            m.put("player", si.getActivatingPlayer() == null ? null : si.getActivatingPlayer().getId());
            m.put("text", si.getStackDescription() == null ? null : si.getStackDescription().replaceAll(" \\(\\d+\\)", ""));
            stack.add(m);
        }
        s.put("stack", stack);
        s.put("log", recentLog(game));
        emit(s);
    }

    /**
     * The last 60 meaningful lines of Forge's game log, oldest first. Mana taps, phase steps, stack
     * resolutions and rules reminders are left out; card ids like "(123)" are removed.
     */
    static List<String> recentLog(Game game) {
        List<String> lines = new ArrayList<>();
        for (GameLogEntry e : game.getGameLog().getLogEntries(null)) { // newest first
            GameLogEntryType t = e.type();
            if (t == GameLogEntryType.MANA || t == GameLogEntryType.PHASE || t == GameLogEntryType.STACK_RESOLVE
                    || t == GameLogEntryType.EFFECT_REPLACED || t == GameLogEntryType.PLAYER_CONTROL || t == GameLogEntryType.TURN) continue;
            lines.add(e.message().replaceAll(" \\(\\d+\\)", ""));
            if (lines.size() >= 60) break;
        }
        java.util.Collections.reverse(lines);
        return lines;
    }

    static final Keyword[] COMBAT_KW = {
        Keyword.FLYING, Keyword.REACH, Keyword.FIRST_STRIKE, Keyword.DOUBLE_STRIKE, Keyword.DEATHTOUCH, Keyword.TRAMPLE,
        Keyword.VIGILANCE, Keyword.MENACE, Keyword.LIFELINK, Keyword.INDESTRUCTIBLE, Keyword.DEFENDER, Keyword.HASTE,
    };

    static List<Object> cards(Iterable<Card> cs) {
        List<Object> out = new ArrayList<>();
        for (Card c : cs) {
            // Forge keeps rules bookkeeping as invisible "effect" cards (e.g. "Commander Effect"); emblems stay.
            if (c.isImmutable() && !c.isEmblem()) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", c.getId());
            m.put("name", c.isFaceDown() ? "Face-down card" : c.getName());
            if (c.isTapped()) m.put("tapped", true);
            if (c.isToken()) m.put("token", true);
            if (c.isCommander()) m.put("commander", true);
            if (c.isLand()) m.put("land", true);
            if (c.isCreature()) {
                m.put("creature", true);
                m.put("power", c.getNetPower());
                m.put("toughness", c.getNetToughness());
                if (c.getDamage() > 0) m.put("damage", c.getDamage());
                if (c.isSick()) m.put("sick", true);
                // Goaded: it must attack each combat, and not the players who goaded it.
                try {
                    if (c.isGoaded()) {
                        List<Integer> by = new ArrayList<>();
                        for (var pl : c.getGoaded()) by.add(pl.getId());
                        m.put("goadedBy", by);
                    }
                } catch (RuntimeException e) {
                    /* older Forge: no goad info */
                }
                // Combat keywords, for the coach's attack and block advice.
                List<String> kw = new ArrayList<>();
                for (Keyword k : COMBAT_KW) if (c.hasKeyword(k)) kw.add(k.toString());
                if (!kw.isEmpty()) m.put("keywords", kw);
                var combat = c.getGame() == null ? null : c.getGame().getCombat();
                if (combat != null && combat.isAttacking(c)) {
                    m.put("attacking", true);
                    var def = combat.getDefenderPlayerByAttacker(c);
                    if (def != null) m.put("attackingPlayer", def.getId());
                }
                if (combat != null && combat.isBlocking(c)) {
                    List<Integer> blocked = new ArrayList<>();
                    for (var a : combat.getAttackersBlockedBy(c)) blocked.add(a.getId());
                    m.put("blocking", blocked);
                }
            }
            if (c.getAttachedTo() != null) m.put("attachedTo", c.getAttachedTo().getId());
            Map<String, Object> counters = new LinkedHashMap<>();
            for (var e : c.getCounters().entrySet()) counters.put(String.valueOf(e.getElement()), e.getCount());
            if (!counters.isEmpty()) m.put("counters", counters);
            if (c.getController() != null && c.getOwner() != null && c.getController() != c.getOwner()) m.put("controller", c.getController().getId());
            out.add(m);
        }
        return out;
    }
}
