// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import forge.deck.Deck;
import forge.deck.io.DeckSerializer;
import forge.game.Game;
import forge.game.GameRules;
import forge.game.GameType;
import forge.game.card.CardView;
import forge.game.player.Player;
import forge.game.player.PlayerView;
import forge.game.player.RegisteredPlayer;
import forge.gamemodes.match.HostedMatch;
import forge.gui.GuiBase;
import forge.interfaces.IGameController;
import forge.model.FModel;
import forge.player.GamePlayerUtil;
import forge.player.LobbyPlayerHuman;
import forge.player.PlayerControllerHuman;
import forge.game.card.CardCollection;
import forge.game.card.CardCollectionView;
import forge.util.GuiDisplayUtil;
import forge.util.MyRandom;
import forge.LobbyPlayer;
import forge.ai.LobbyPlayerAi;
import forge.ai.PlayerControllerAi;
import forge.game.GameLogEntryType;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * PodLab bridge, phase 2: you play seat 1 yourself, Forge's AI plays the others. The table is
 * streamed like Spectate (your hand only; opponents' hands as counts), plus your prompts and dialogs
 * through WebGui. Commands on stdin, one per line: "card <id>", "player <id>", "ok", "cancel",
 * "mana <W|U|B|R|G|C>", "answer <askId> <value>", "speed <ms>", "concede", "stop".
 *
 * Usage: java -cp forge.jar:bridge ct.bridge.Play <delayMs> <seed|-> <you.dck> <opponent.dck> [...]
 */
public final class Play {
    private static volatile WebGui GUI;
    private static volatile Game game;
    private static volatile HostedMatch match;
    private static volatile Player me;
    /** Play tester: your deck against a "goldfish" that only plays lands, plus library tools. */
    static final boolean GOLDFISH = Boolean.getBoolean("ct.goldfish");

    public static void main(String[] args) throws Exception {
        if (System.getProperty("java.awt.headless") == null) System.setProperty("java.awt.headless", "true");
        Spectate.setDelay(600); // loads Spectate now, so it keeps the real stdout for our protocol
        System.setOut(new PrintStream(System.err, true));
        if (args.length < 4) {
            Spectate.emit(Map.of("type", "error", "message", "usage: <delayMs> <seed|-> <you.dck> <opponent.dck> [...]"));
            System.exit(2);
        }
        Spectate.setDelay(Integer.parseInt(args[0]));
        if (!"-".equals(args[1])) MyRandom.setRandom(new Random(Long.parseLong(args[1])));

        Spectate.emit(Map.of("type", "status", "message", "Loading Forge's card database"));
        GuiBase.setInterface(new forge.GuiDesktop());
        FModel.initialize(null, null);
        Spectate.silence();
        GUI = new WebGui();
        if (GOLDFISH) GUI.theirStops.clear(); // the goldfish's turns pass without stopping

        List<RegisteredPlayer> players = new ArrayList<>();
        RegisteredPlayer you = null;
        for (int i = 2; i < args.length; i++) {
            Deck d = DeckSerializer.fromFile(new File(args[i]));
            if (d == null) {
                Spectate.emit(Map.of("type", "error", "message", "Could not load deck " + args[i]));
                System.exit(3);
            }
            RegisteredPlayer rp = RegisteredPlayer.forCommander(d);
            if (i == 2) {
                rp.setPlayer(new CasualHuman("You"));
                you = rp;
            } else {
                LobbyPlayerAi base = (LobbyPlayerAi) GamePlayerUtil.createAiPlayer(d.getName(), i - 2);
                DiceAi ai = new DiceAi(d.getName());
                ai.setAiProfile(base.getAiProfile());
                rp.setPlayer(ai);
            }
            players.add(rp);
        }
        rollForFirst(players);

        Thread input = new Thread(Play::readCommands, "ct-commands");
        input.setDaemon(true);
        input.start();

        Thread watch = new Thread(Play::watchForStalls, "ct-stall-watch");
        watch.setDaemon(true);
        watch.start();

        GameRules rules = new GameRules(GameType.Commander);
        rules.setAppliedVariants(EnumSet.of(GameType.Commander));
        match = new HostedMatch();
        Object done = new Object();
        match.setEndGameHook(() -> {
            synchronized (done) {
                done.notifyAll();
            }
        });
        Spectate.emit(Map.of("type", "status", "message", "Game starting"));
        match.startMatch(rules, EnumSet.of(GameType.Commander), players, Map.of(you, GUI), null);
        Spectate.silence(); // starting a match picks match music; stop it again

        // The game runs on Forge's own thread; find it, then watch it.
        for (int i = 0; i < 600 && match.getGame() == null; i++) Thread.sleep(100);
        game = match.getGame();
        if (game == null) {
            Spectate.emit(Map.of("type", "error", "message", "Forge didn't start the game."));
            System.exit(4);
        }
        Player human = game.getPlayers().get(0);
        me = human;
        GUI.humanId = human.getId();
        GUI.playable = () -> playable(human);
        GUI.undo = () -> {
            Map<String, Object> u = new LinkedHashMap<>();
            boolean can = controller() instanceof PlayerControllerHuman pch && pch.canUndoLastAction();
            u.put("can", can);
            String why = game.getUndoManager().whyNot();
            if (!can && why != null) u.put("why", why);
            return u;
        };
        Spectate.viewer = human.getId();
        Spectate.emit(Map.of("type", "seat", "player", human.getId()));
        game.subscribeToEvents(new Spectate.Listener(game));
        Spectate.snapshot(game, "start", true);

        while (!game.isGameOver()) {
            synchronized (done) {
                done.wait(1000);
            }
        }
        Spectate.snapshot(game, "end", true);
        Map<String, Object> end = new LinkedHashMap<>();
        end.put("type", "finished");
        end.put("winner", game.getOutcome() != null && !game.getOutcome().isDraw() && game.getOutcome().getWinningLobbyPlayer() != null
                ? game.getOutcome().getWinningLobbyPlayer().getName() : null);
        Spectate.emit(end);
        System.exit(0);
    }

    /** Cards you can play or activate right now (mana abilities don't count: they're for paying). */
    /**
     * Costs Forge can't check without asking you: for convoke, improvise, delve, assist, emerge, offering and waterbend,
     * Forge's mana check opens the real choice (which creatures to tap, which cards to exile) for the player, even when
     * only testing. That once trapped a player in a cast they never started, reopened at every priority. These stay
     * listed without the check; the page judges them.
     */
    static boolean asksWhileChecking(forge.game.spellability.SpellAbility sa) {
        if (sa.hasParam("TapCreaturesForMana")) return true;
        forge.game.card.Card host = sa.getHostCard();
        String text = host == null || host.getOracleText() == null ? "" : host.getOracleText().toLowerCase();
        return text.matches("(?s).*\\b(convoke|improvise|delve|assist|emerge|offering|waterbend)\\b.*");
    }

    static List<Integer> playable(Player p) {
        List<Integer> out = new ArrayList<>();
        List<forge.game.card.Card> cards = new ArrayList<>();
        for (forge.game.zone.ZoneType z : List.of(forge.game.zone.ZoneType.Hand, forge.game.zone.ZoneType.Battlefield, forge.game.zone.ZoneType.Command)) {
            for (forge.game.card.Card c : p.getCardsIn(z)) cards.add(c);
        }
        for (forge.game.card.Card c : p.getCardsActivatableInExternalZones(true)) if (!cards.contains(c)) cards.add(c);
        for (forge.game.card.Card c : cards) {
            for (forge.game.spellability.SpellAbility sa : c.getAllPossibleAbilities(p, true)) {
                if (sa.isManaAbility()) continue;
                // "Can't be cast" and "can't be activated" effects (Void Winnower, Rule of Law, Pithing Needle): Forge's
                // playable check skips them and refuses only when you click, so the card looked playable but did nothing.
                try {
                    if (!sa.checkRestrictions(p)) continue;
                } catch (RuntimeException e) {
                    /* when unsure, let Forge decide on click */
                }
                boolean affordable;
                try {
                    affordable = sa.isLandAbility() || asksWhileChecking(sa) || forge.ai.ComputerUtilMana.canPayManaCost(sa, p, 0, false);
                } catch (RuntimeException e) {
                    affordable = true; // when unsure, let Forge decide on click
                }
                if (affordable) {
                    out.add(c.getId());
                    break;
                }
            }
        }
        return out;
    }

    /** Play tester tools: they act on your library directly, then Forge carries on (draw triggers and all). */
    private static void tester(String cmd, int n) {
        Player me = Play.me;
        if (game == null || me == null || game.isGameOver()) return;
        int count = Math.max(1, Math.min(n, 99));
        if (cmd.equals("library") || cmd.equals("peek")) {
            List<forge.game.card.Card> lib = new ArrayList<>();
            for (forge.game.card.Card c : me.getCardsIn(forge.game.zone.ZoneType.Library)) lib.add(c);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("type", cmd);
            m.put("cards", Spectate.cards(cmd.equals("peek") ? lib.subList(0, Math.min(count, lib.size())) : lib));
            Spectate.emit(m);
            return;
        }
        game.getAction().invoke(() -> {
            try {
                switch (cmd) {
                    case "draw" -> me.drawCards(count);
                    case "tutor" -> {
                        forge.game.card.Card c = game.findById(n);
                        if (c == null || !me.getCardsIn(forge.game.zone.ZoneType.Library).contains(c)) {
                            Spectate.emit(Map.of("type", "notice", "message", "That card isn't in your library any more."));
                            return;
                        }
                        game.getAction().moveToHand(c, null);
                        me.shuffle(null);
                        Spectate.emit(Map.of("type", "notice", "message", "Put " + c.getName() + " into your hand and shuffled."));
                    }
                    case "scry" -> game.getAction().scry(List.of(me), count, null);
                    case "surveil" -> {
                        // Forge's surveil expects a spell or ability as its cause; use an empty one from your commander.
                        forge.game.card.Card host = me.getCardsIn(forge.game.zone.ZoneType.Command).isEmpty()
                                ? me.getCardsIn(forge.game.zone.ZoneType.Library).getFirst() : me.getCardsIn(forge.game.zone.ZoneType.Command).getFirst();
                        me.surveil(count, new forge.game.spellability.SpellAbility.EmptySa(host, me), forge.game.ability.AbilityKey.newMap());
                    }
                    case "shuffle" -> me.shuffle(null);
                    default -> { }
                }
                game.getAction().checkStateEffects(true);
            } catch (Throwable t) {
                Spectate.emit(Map.of("type", "warning", "message", cmd + " failed: " + t));
            }
            Spectate.snapshot(game, "tester", true);
        });
    }

    private static IGameController controller() {
        return GUI.getGameController();
    }

    private static CardView card(int id) {
        if (game == null) return null;
        var c = game.findById(id);
        return c == null ? null : c.getView();
    }

    private static PlayerView player(int id) {
        if (game == null) return null;
        for (Player p : game.getPlayers()) if (p.getId() == id) return p.getView();
        return null;
    }

    /** Clicks go through Forge's GUI thread, like the desktop app's. */
    private static void onGui(Runnable r) {
        GuiBase.getInterface().invokeInEdtLater(() -> {
            try {
                r.run();
            } catch (Throwable t) {
                Spectate.emit(Map.of("type", "warning", "message", "action failed: " + t));
            }
        });
    }

    private static void readCommands() {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(System.in))) {
            String line;
            while ((line = r.readLine()) != null) {
                line = line.trim();
                String[] p = line.split(" ", 3);
                try {
                    switch (p[0]) {
                        case "card" -> {
                            CardView c = card(Integer.parseInt(p[1]));
                            if (c != null) onGui(() -> controller().selectCard(c, null, null));
                        }
                        case "player" -> {
                            PlayerView pv = player(Integer.parseInt(p[1]));
                            if (pv != null) onGui(() -> controller().selectPlayer(pv, null));
                        }
                        case "ok" -> onGui(() -> controller().selectButtonOk());
                        case "cancel" -> onGui(() -> controller().selectButtonCancel());
                        // Forge's Cancel means "undo if possible, else end the turn": these two do one thing each.
                        case "undo" -> onGui(() -> controller().undoLastAction());
                        case "endturn" -> onGui(() -> {
                            if (controller() instanceof PlayerControllerHuman pch) {
                                pch.autoPassUntilEndOfTurn();
                                pch.selectButtonOk();
                            }
                        });
                        case "mana" -> {
                            byte color = switch (p[1]) {
                                case "W" -> forge.card.MagicColor.WHITE;
                                case "U" -> forge.card.MagicColor.BLUE;
                                case "B" -> forge.card.MagicColor.BLACK;
                                case "R" -> forge.card.MagicColor.RED;
                                case "G" -> forge.card.MagicColor.GREEN;
                                default -> forge.card.MagicColor.COLORLESS;
                            };
                            onGui(() -> controller().useMana(color));
                        }
                        case "answer" -> GUI.answer(p[1], p.length > 2 ? p[2] : "");
                        case "speed" -> Spectate.setDelay(Math.max(0, Integer.parseInt(p[1])));
                        // Holds the robots (they wait between events); your own moves still go through.
                        case "pause" -> Spectate.setPaused(true);
                        case "resume" -> Spectate.setPaused(false);
                        case "concede" -> onGui(() -> controller().concede());
                        // A robot is stuck looping a combo: call the game for it (everyone else loses).
                        case "callwin" -> {
                            int wid = Integer.parseInt(p[1]);
                            Game g = game;
                            if (g == null || g.isGameOver()) break;
                            Player winner = null;
                            for (Player pl : g.getPlayers()) if (pl.getId() == wid) winner = pl;
                            if (winner == null) break;
                            final Player w = winner;
                            onGui(() -> {
                                for (Player pl : g.getPlayers()) if (pl != w && !pl.hasLost()) pl.loseConditionMet(forge.game.player.GameLossReason.OpponentWon, null);
                                g.getAction().checkGameOverCondition();
                                Spectate.emit(Map.of("type", "notice", "message", "Called the game: " + w.getName() + " wins with a looping combo."));
                            });
                        }
                        case "draw", "tutor", "peek", "scry", "surveil", "shuffle", "library" -> {
                            if (GOLDFISH) tester(p[0], p.length > 1 ? Integer.parseInt(p[1]) : 1);
                        }
                        // Phase stops: "stops mine MAIN1,MAIN2" or "stops theirs END_OF_TURN" (empty list = none).
                        case "stops" -> {
                            java.util.Set<forge.game.phase.PhaseType> set = "mine".equals(p[1]) ? GUI.myStops : GUI.theirStops;
                            java.util.EnumSet<forge.game.phase.PhaseType> next = java.util.EnumSet.noneOf(forge.game.phase.PhaseType.class);
                            if (p.length > 2) for (String ph : p[2].split(",")) if (!ph.isBlank()) next.add(forge.game.phase.PhaseType.valueOf(ph.trim()));
                            synchronized (set) { set.clear(); set.addAll(next); }
                        }
                        case "stop" -> System.exit(0);
                        default -> { }
                    }
                } catch (RuntimeException e) {
                    Spectate.emit(Map.of("type", "warning", "message", "bad command: " + line));
                }
            }
        } catch (Exception ignored) {
            // stdin closed: the app went away
        }
        System.exit(0);
    }

    /** The player the dice picked to go first, and the line that says how. */
    static LobbyPlayer FIRST;
    static String DICE_LINE;

    /**
     * Who goes first, by dice: every player rolls a d20 and the highest roll starts; a tie for highest rolls again
     * (only the tied players). Forge's own pick is a random player who then chooses who starts, so every player here
     * chooses the dice winner. Its own random source, so seeded games stay the same, and every seat has the same odds.
     */
    static void rollForFirst(List<RegisteredPlayer> players) {
        java.security.SecureRandom rnd = new java.security.SecureRandom();
        List<RegisteredPlayer> rolling = new ArrayList<>(players);
        StringBuilder line = new StringBuilder("Rolling for first (d20): ");
        for (int round = 0; ; round++) {
            int best = 0;
            List<RegisteredPlayer> top = new ArrayList<>();
            if (round > 0) line.append("; tie, again: ");
            for (int k = 0; k < rolling.size(); k++) {
                int r = 1 + rnd.nextInt(20);
                line.append(k > 0 ? ", " : "").append(rolling.get(k).getPlayer().getName()).append(" ").append(r);
                if (r > best) {
                    best = r;
                    top.clear();
                }
                if (r == best) top.add(rolling.get(k));
            }
            if (top.size() == 1) {
                FIRST = top.get(0).getPlayer();
                line.append(". ").append(FIRST.getName()).append(" goes first.");
                break;
            }
            rolling = top;
        }
        DICE_LINE = line.toString();
        Spectate.emit(Map.of("type", "status", "message", DICE_LINE));
    }

    /** Called when Forge asks the player it picked who should start: always the dice winner. */
    /**
     * A robot that stops moving (Forge's AI stuck deciding, no error) used to leave the table frozen with no word why.
     * After a minute of silence while it's a robot's move, say so at the table and put where Forge is stuck (the game
     * threads' stacks) in the game's log. Once per stall; again only after the game moves on.
     */
    static void watchForStalls() {
        boolean reported = false;
        while (true) {
            try {
                Thread.sleep(5000);
            } catch (InterruptedException e) {
                return;
            }
            Game g = game;
            if (g == null || g.isGameOver()) continue;
            long quiet = System.currentTimeMillis() - Spectate.lastActivity;
            if (quiet < 60_000 || !Spectate.waitingOnRobot || Spectate.isPaused()) {
                if (quiet < 60_000) reported = false;
                continue;
            }
            if (reported) continue;
            reported = true;
            String who = "A robot";
            try {
                Player pp = g.getPhaseHandler().getPriorityPlayer();
                if (pp == null) pp = g.getPhaseHandler().getPlayerTurn();
                if (pp != null) who = pp.getName();
            } catch (RuntimeException ignored) {
                /* keep the generic name */
            }
            List<String> stacks = new ArrayList<>();
            for (Map.Entry<Thread, StackTraceElement[]> t : Thread.getAllStackTraces().entrySet()) {
                StackTraceElement[] st = t.getValue();
                boolean forgeCode = false;
                for (StackTraceElement f : st) if (f.getClassName().startsWith("forge.")) { forgeCode = true; break; }
                if (!forgeCode || t.getKey().getName().startsWith("ct-")) continue;
                StringBuilder sb = new StringBuilder(t.getKey().getName()).append(" (").append(t.getKey().getState()).append("):");
                for (int i = 0; i < Math.min(30, st.length); i++) sb.append("\n  at ").append(st[i]);
                stacks.add(sb.toString());
            }
            Spectate.emit(Map.of("type", "stall", "who", who, "seconds", quiet / 1000, "stacks", stacks));
            Spectate.emit(Map.of("type", "notice", "message", who + " has been thinking for over a minute: Forge's AI may be stuck. Keep waiting, or use Concede or Leave to end the game."));
        }
    }

    static Player starter(Game game, Player asked) {
        for (Player p : game.getPlayers()) {
            if (p.getLobbyPlayer() == FIRST) {
                if (DICE_LINE != null) {
                    game.getGameLog().add(GameLogEntryType.INFORMATION, DICE_LINE);
                    DICE_LINE = null;
                }
                return p;
            }
        }
        return asked;
    }

    /** A robot seat that, like every seat, lets the dice decide who goes first. */
    static final class DiceAi extends LobbyPlayerAi {
        DiceAi(String name) {
            super(name, null);
        }

        @Override
        public Player createIngamePlayer(Game game, int id) {
            Player ai = new Player(getName(), game, id);
            ai.setFirstController(new PlayerControllerAi(game, ai, this) {
                @Override
                public Player chooseStartingPlayer(boolean isFirstGame) {
                    return starter(game, ai);
                }

                // Robots follow the app's plans (Robots: planeswalker playbooks, deck plans). Anything unexpected
                // falls back to Forge's own choice.
                @Override
                public List<forge.game.spellability.SpellAbility> chooseSpellAbilityToPlay() {
                    try {
                        return Robots.play(this, ai, super::chooseSpellAbilityToPlay);
                    } catch (RuntimeException e) {
                        return super.chooseSpellAbilityToPlay();
                    }
                }

                @Override
                public void declareAttackers(Player attacker, forge.game.combat.Combat combat) {
                    super.declareAttackers(attacker, combat);
                    try {
                        Robots.focus(ai, combat);
                    } catch (RuntimeException e) {
                        /* Forge's attacks stand */
                    }
                }

                @Override
                public boolean mulliganKeepHand(Player firstPlayer, int cardsToReturn) {
                    try {
                        Boolean k = Robots.keep(ai, cardsToReturn);
                        if (k != null) return k;
                    } catch (RuntimeException e) {
                        /* Forge decides */
                    }
                    return super.mulliganKeepHand(firstPlayer, cardsToReturn);
                }
            });
            return ai;
        }
    }

    /**
     * Your seat. Casual Commander: the first mulligan is free (you keep seven), the second costs one card, and so on.
     * Forge frees the first one only with three or more players, so with two (the Play tester, a 1-v-1) you put back
     * one card fewer than Forge asks.
     */
    static final class CasualHuman extends LobbyPlayerHuman {
        CasualHuman(String name) {
            super(name);
        }

        @Override
        public Player createIngamePlayer(Game game, int id) {
            Player p = new Player(GuiDisplayUtil.personalizeHuman(getName()), game, id);
            p.setFirstController(new PlayerControllerHuman(game, p, this) {
                @Override
                public Player chooseStartingPlayer(boolean isFirstGame) {
                    return starter(game, p);
                }

                @Override
                public CardCollectionView tuckCardsViaMulligan(CardCollectionView hand, int n) {
                    int m = game.getPlayers().size() <= 2 ? n - 1 : n;
                    return m <= 0 ? new CardCollection() : super.tuckCardsViaMulligan(hand, m);
                }
            });
            return p;
        }
    }
}
