// PodLab bridge to Forge. Copyright (C) 2026 The PodLab contributors.
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is free software under the GNU GPL v3 or later; see apps/web/forge-bridge/LICENSE.

package ct.bridge;

import forge.LobbyPlayer;
import forge.deck.CardPool;
import forge.game.GameEntityView;
import forge.game.GameView;
import forge.game.card.CardView;
import forge.game.phase.PhaseType;
import forge.game.player.DelayedReveal;
import forge.game.player.IHasIcon;
import forge.game.player.PlayerView;
import forge.game.spellability.SpellAbilityView;
import forge.game.zone.ZoneType;
import forge.gamemodes.match.AbstractGuiGame;
import forge.gamemodes.match.Selection;
import forge.item.PaperCard;
import forge.localinstance.skin.FSkinProp;
import forge.trackable.TrackableCollection;
import forge.trackable.TrackableObject;
import forge.util.FSerializableFunction;
import forge.util.ITriggerEvent;

import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Forge's game talks to a human player through IGuiGame: a prompt with OK/Cancel buttons and
 * clickable cards (Forge's own "inputs" for priority, mana payment, attacks, blocks and targets),
 * plus dialogs (pick from a list, yes/no, a number, an order). This one sends all of that to the
 * app as JSON lines and waits for the answers on stdin, so every rule Forge knows works unchanged.
 *
 * Out: {"type":"prompt",...} whenever the prompt, buttons or selectable cards change;
 *      {"type":"ask","id":n,"kind":...} for a dialog (the game waits for "answer n ...").
 * In (see Play): "card <id>", "player <id>", "ok", "cancel", "mana <W|U|B|R|G|C>", "answer <n> <value>".
 */
public final class WebGui extends AbstractGuiGame {
    private final AtomicInteger askSeq = new AtomicInteger();
    private final AtomicInteger promptSeq = new AtomicInteger();
    private final BlockingQueue<String[]> answers = new LinkedBlockingQueue<>();
    private volatile String prompt = "";
    private volatile Integer promptCard;
    /** The prompt card's name: a land entering (shockland's "pay 2 life?") isn't in any zone the page shows. */
    private volatile String promptCardName;
    private volatile String okLabel = "OK", cancelLabel = "Cancel";
    private volatile boolean okOn, cancelOn;
    private volatile Selection selection = Selection.NONE;
    /** Phases (empty stack) where you get a chance to act; elsewhere priority passes by itself. */
    // (Created after Forge has loaded: PhaseType reads translated names.)
    final Set<PhaseType> myStops = EnumSet.of(PhaseType.MAIN1, PhaseType.MAIN2);
    final Set<PhaseType> theirStops = EnumSet.of(PhaseType.COMBAT_DECLARE_ATTACKERS, PhaseType.END_OF_TURN);
    volatile int humanId = -1;
    /** Your cards with something you can do now (Forge leaves this to the window); set by Play. */
    volatile java.util.function.Supplier<List<Integer>> playable;
    /** Whether your last action can be taken back now, and Forge's reason when not. */
    volatile java.util.function.Supplier<Map<String, Object>> undo;

    /** Called by Play's stdin reader. */
    void answer(String id, String value) {
        answers.add(new String[] { id, value });
    }

    // ----- the prompt -----

    private void emitPrompt() {
        // While declaring attackers or blockers the board changes with each click, without a game event.
        if (prompt != null && (prompt.contains("to block") || prompt.contains("to attack"))) Spectate.refresh();
        else Spectate.flush();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", "prompt");
        m.put("seq", promptSeq.incrementAndGet());
        m.put("message", prompt);
        if (promptCard != null) m.put("card", promptCard);
        if (promptCardName != null) m.put("cardName", promptCardName);
        m.put("ok", Map.of("label", okLabel, "enabled", okOn));
        m.put("cancel", Map.of("label", cancelLabel, "enabled", cancelOn));
        Selection s = selection;
        List<Object> sel = new ArrayList<>();
        if (s.cards() != null) for (CardView c : s.cards()) sel.add(c.getId());
        List<Object> targets = new ArrayList<>();
        List<Object> players = new ArrayList<>();
        if (s.targets() != null) for (TrackableObject o : s.targets()) {
            if (o instanceof PlayerView p) players.add(p.getId());
            else if (o instanceof CardView c) targets.add(c.getId());
        }
        List<Object> chosen = new ArrayList<>();
        if (s.chosen() != null) for (TrackableObject o : s.chosen()) chosen.add(o.getId());
        List<Object> actionable = new ArrayList<>();
        if (s.actionable() != null) for (CardView c : s.actionable()) actionable.add(c.getId());
        if (actionable.isEmpty() && playable != null && prompt.startsWith("Priority: You")) {
            try {
                actionable.addAll(playable.get());
            } catch (RuntimeException ignored) {
                // the game moved on while we looked
            }
        }
        // Names too: some choices are cards that aren't on the table (e.g. in your library).
        List<Object> named = new ArrayList<>();
        if (s.cards() != null) for (CardView c : s.cards()) named.add(Map.of("id", c.getId(), "name", c.getName()));
        if (s.targets() != null) for (TrackableObject o : s.targets()) if (o instanceof CardView c) named.add(Map.of("id", c.getId(), "name", c.getName()));
        m.put("cards", named);
        m.put("selectable", sel);
        m.put("targets", targets);
        m.put("players", players);
        m.put("chosen", chosen);
        m.put("actionable", actionable);
        var u = undo;
        if (u != null) {
            try {
                m.put("undo", u.get());
            } catch (RuntimeException e) {
                // no undo info this time
            }
        }
        m.put("min", s.min());
        m.put("max", s.max());
        Spectate.emit(m);
    }

    @Override
    public void showPromptMessage(PlayerView playerView, String message, CardView card) {
        prompt = clean(message);
        promptCard = card == null ? null : card.getId();
        promptCardName = card == null ? null : card.getName();
        emitPrompt();
    }

    @Override
    public void updateButtons(PlayerView owner, String label1, String label2, boolean enable1, boolean enable2, boolean focus1) {
        okLabel = label1 == null ? "OK" : label1;
        cancelLabel = label2 == null ? "Cancel" : label2;
        okOn = enable1;
        cancelOn = enable2;
        emitPrompt();
    }

    @Override
    public void setSelection(Selection s) {
        super.setSelection(s);
        selection = s == null ? Selection.NONE : s;
        emitPrompt();
    }

    static String clean(String s) {
        if (s == null) return "";
        return s.replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", "").replaceAll(" \\(\\d+\\)", "").trim();
    }

    // ----- dialogs -----

    private static String label(Object o) {
        if (o instanceof CardView c) return c.getName();
        if (o instanceof PlayerView p) return p.getName();
        return clean(String.valueOf(o));
    }

    private static Map<String, Object> option(int i, Object o, String text) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("i", i);
        m.put("label", text);
        if (o instanceof CardView c) m.put("card", c.getId());
        // The card a choice is about (a card, or the source of an ability or trigger), for its picture.
        CardView cv = o instanceof CardView c ? c : o instanceof forge.game.card.IHasCardView h ? h.getCardView() : null;
        if (cv != null && cv.getName() != null && !cv.getName().isBlank()) m.put("name", cv.getName());
        if (o instanceof PlayerView p) m.put("player", p.getId());
        return m;
    }

    private <T> List<Object> options(List<T> xs, FSerializableFunction<T, String> display) {
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < xs.size(); i++) {
            T x = xs.get(i);
            out.add(option(i, x, display != null ? clean(display.apply(x)) : label(x)));
        }
        return out;
    }

    /** Send a question and wait for its answer (the game is paused meanwhile). */
    private String ask(Map<String, Object> q) {
        Spectate.flush();
        int id = askSeq.incrementAndGet();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", "ask");
        m.put("id", id);
        m.putAll(q);
        Spectate.emit(m);
        try {
            while (true) {
                String[] a = answers.poll(1, TimeUnit.SECONDS);
                if (a == null) continue;
                if (a[0].equals(String.valueOf(id))) {
                    Spectate.emit(Map.of("type", "asked", "id", id));
                    return a[1];
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "";
        }
    }

    private static List<Integer> indexes(String v) {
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

    private <T> List<T> pick(String title, int min, int max, List<T> xs, FSerializableFunction<T, String> display, CardView about) {
        if (xs == null || xs.isEmpty()) return new ArrayList<>();
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "choose");
        q.put("title", clean(title));
        q.put("min", min);
        q.put("max", max);
        q.put("options", options(xs, display));
        if (about != null) q.put("card", about.getId());
        List<T> out = new ArrayList<>();
        for (int i : indexes(ask(q))) if (i >= 0 && i < xs.size() && !out.contains(xs.get(i))) out.add(xs.get(i));
        // Never hand Forge fewer than it requires.
        for (int i = 0; out.size() < min && i < xs.size(); i++) if (!out.contains(xs.get(i))) out.add(xs.get(i));
        return out.size() > max ? new ArrayList<>(out.subList(0, max)) : out;
    }

    @Override
    public <T> List<T> getChoices(String message, int min, int max, List<T> choices, List<T> selected, FSerializableFunction<T, String> display) {
        return pick(message, min, max, choices, display, null);
    }

    @Override
    public <T> List<T> many(String title, String topCaption, int min, int max, List<T> source, List<T> destination, CardView referenceCard) {
        return pick(title + (topCaption != null && !topCaption.isBlank() ? ": " + topCaption : ""), min, max, source, null, referenceCard);
    }

    @Override
    public <T> T oneOrNone(String message, List<T> choices) {
        List<T> r = pick(message, 0, 1, choices, null, null);
        return r.isEmpty() ? null : r.get(0);
    }

    @Override
    public <T> T one(String message, List<T> choices, FSerializableFunction<T, String> display) {
        List<T> r = pick(message, 1, 1, choices, display, null);
        return r.isEmpty() ? null : r.get(0);
    }

    @Override
    public <T> OrderResult<T> order(String title, String top, int remainingObjectsMin, int remainingObjectsMax, List<T> sourceChoices, List<T> destChoices, CardView referenceCard, boolean sideboardingMode, boolean canRemember) {
        if (sourceChoices == null || sourceChoices.size() <= 1) return new OrderResult<>(sourceChoices == null ? new ArrayList<>() : new ArrayList<>(sourceChoices), false);
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "order");
        q.put("title", clean(title + (top != null && !top.isBlank() ? " (" + top + ")" : "")));
        q.put("options", options(sourceChoices, null));
        if (referenceCard != null) q.put("card", referenceCard.getId());
        List<T> out = new ArrayList<>();
        for (int i : indexes(ask(q))) if (i >= 0 && i < sourceChoices.size() && !out.contains(sourceChoices.get(i))) out.add(sourceChoices.get(i));
        for (T x : sourceChoices) if (!out.contains(x)) out.add(x);
        return new OrderResult<>(out, false);
    }

    @Override
    public <T> List<T> insertInList(String title, T newItem, List<T> oldItems) {
        List<T> out = new ArrayList<>(oldItems);
        out.add(0, newItem);
        return out;
    }

    @Override
    public boolean confirm(CardView c, String question, boolean defaultIsYes, List<String> options) {
        String yes = options != null && options.size() > 0 ? options.get(0) : "Yes";
        String no = options != null && options.size() > 1 ? options.get(1) : "No";
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "confirm");
        q.put("title", clean(question));
        q.put("yes", yes);
        q.put("no", no);
        if (c != null) q.put("card", c.getId());
        return "1".equals(ask(q));
    }

    @Override
    public boolean showConfirmDialog(String message, String title, String yesButtonText, String noButtonText, boolean defaultYes) {
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "confirm");
        q.put("title", clean((title == null || title.isBlank() ? "" : title + ": ") + message));
        q.put("yes", yesButtonText == null ? "Yes" : yesButtonText);
        q.put("no", noButtonText == null ? "No" : noButtonText);
        return "1".equals(ask(q));
    }

    @Override
    public int showOptionDialog(String message, String title, FSkinProp icon, List<String> options, int defaultOption) {
        if (options == null || options.isEmpty()) return -1;
        List<String> r = pick((title == null || title.isBlank() ? "" : title + ": ") + message, 1, 1, options, null, null);
        return r.isEmpty() ? defaultOption : options.indexOf(r.get(0));
    }

    @Override
    public String showInputDialog(String message, String title, FSkinProp icon, String initialInput, List<String> inputOptions, boolean isNumeric) {
        if (inputOptions != null && !inputOptions.isEmpty()) {
            List<String> r = pick((title == null ? "" : title + ": ") + message, 1, 1, inputOptions, null, null);
            return r.isEmpty() ? initialInput : r.get(0);
        }
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", isNumeric ? "number" : "text");
        q.put("title", clean((title == null || title.isBlank() ? "" : title + ": ") + message));
        if (initialInput != null) q.put("initial", initialInput);
        return ask(q);
    }

    private Integer number(String message, int min, int max) {
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "number");
        q.put("title", clean(message));
        q.put("min", min);
        q.put("max", max);
        try {
            int n = Integer.parseInt(ask(q).trim());
            return Math.max(min, Math.min(max, n));
        } catch (NumberFormatException e) {
            return min;
        }
    }

    @Override
    public Integer getInteger(String message, int min, int max, boolean sortDesc) {
        return number(message, min, max);
    }

    @Override
    public Integer getInteger(String message, int min, int max, int cutoff) {
        return number(message, min, Math.min(max, cutoff));
    }

    @Override
    public SpellAbilityView getAbilityToPlay(CardView hostCard, List<SpellAbilityView> abilities, ITriggerEvent triggerEvent) {
        if (abilities == null || abilities.isEmpty()) return null;
        if (abilities.size() == 1) return abilities.get(0);
        List<SpellAbilityView> r = pick("Choose what to do with " + hostCard.getName(), 0, 1, abilities, null, hostCard);
        return r.isEmpty() ? null : r.get(0);
    }

    @Override
    public GameEntityView chooseSingleEntityForEffect(String title, List<? extends GameEntityView> optionList, DelayedReveal delayedReveal, boolean isOptional) {
        List<GameEntityView> xs = new ArrayList<>(optionList);
        List<GameEntityView> r = pick(title, isOptional ? 0 : 1, 1, xs, null, null);
        return r.isEmpty() ? null : r.get(0);
    }

    @Override
    public List<GameEntityView> chooseEntitiesForEffect(String title, List<? extends GameEntityView> optionList, int min, int max, DelayedReveal delayedReveal) {
        return pick(title, min, max, new ArrayList<GameEntityView>(optionList), null, null);
    }

    /**
     * Scry and surveil: Forge hands over the whole library plus the top cards you may move, and reads
     * the answer back as the new order (cards at the front stay on top, cards at the end go to the
     * bottom, or to the graveyard for surveil). Answer: "1,0|2" = top cards in order | the rest.
     */
    @Override
    public List<CardView> manipulateCardList(String title, Iterable<CardView> cards, Iterable<CardView> manipulable, ZoneType zone) {
        List<CardView> all = new ArrayList<>();
        for (CardView c : cards) all.add(c);
        List<CardView> movable = new ArrayList<>();
        for (CardView c : manipulable) movable.add(c);
        if (movable.isEmpty()) return all;
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("kind", "arrange");
        q.put("title", clean(title));
        q.put("away", zone == ZoneType.Graveyard ? "graveyard" : "bottom");
        q.put("options", options(movable, null));
        String[] parts = ask(q).split("\\|", -1);
        List<CardView> top = new ArrayList<>();
        for (int i : indexes(parts[0])) if (i >= 0 && i < movable.size() && !top.contains(movable.get(i))) top.add(movable.get(i));
        List<CardView> away = new ArrayList<>();
        if (parts.length > 1) for (int i : indexes(parts[1])) if (i >= 0 && i < movable.size() && !top.contains(movable.get(i)) && !away.contains(movable.get(i))) away.add(movable.get(i));
        for (CardView c : movable) if (!top.contains(c) && !away.contains(c)) top.add(c); // unmentioned cards stay on top
        List<CardView> out = new ArrayList<>(top);
        for (CardView c : all) if (!movable.contains(c)) out.add(c);
        out.addAll(away);
        return out;
    }

    /** Combat damage: lethal to each blocker in order, the rest to the last one (or the player, with trample). */
    @Override
    public Map<CardView, Integer> assignCombatDamage(CardView attacker, List<CardView> blockers, int damage, GameEntityView defender, boolean overrideOrder, boolean maySkip) {
        Map<CardView, Integer> out = new LinkedHashMap<>();
        int left = damage;
        for (CardView b : blockers) {
            int lethal = Math.max(1, b.getCurrentState().getToughness() - b.getDamage());
            int give = Math.min(left, lethal);
            out.put(b, give);
            left -= give;
        }
        if (left > 0) {
            if (defender instanceof CardView dc && attacker.getCurrentState().hasTrample()) out.merge(dc, left, Integer::sum);
            else if (!blockers.isEmpty()) out.merge(blockers.get(blockers.size() - 1), left, Integer::sum);
            else if (defender instanceof CardView dc) out.merge(dc, left, Integer::sum);
            else out.put(null, left);
        }
        return out;
    }

    @Override
    public Map<Object, Integer> assignGenericAmount(CardView effectSource, Map<Object, Integer> target, int amount, boolean atLeastOne, String amountLabel) {
        Map<Object, Integer> out = new LinkedHashMap<>();
        List<Object> keys = new ArrayList<>(target.keySet());
        if (keys.isEmpty()) return out;
        int left = amount;
        if (atLeastOne) for (Object k : keys) if (left > 0) {
            out.put(k, 1);
            left--;
        }
        out.merge(keys.get(0), left, Integer::sum);
        return out;
    }

    @Override
    public List<PaperCard> sideboard(CardPool sideboard, CardPool main, String message) {
        return Collections.emptyList();
    }

    @Override
    public <T> void reveal(String message, List<T> items) {
        if (items == null || items.isEmpty()) return;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", "reveal");
        m.put("title", clean(message));
        m.put("items", options(items, null));
        Spectate.emit(m);
    }

    @Override
    public void message(String message, String title) {
        Spectate.emit(Map.of("type", "notice", "message", clean((title == null || title.isBlank() ? "" : title + ": ") + message)));
    }

    @Override
    public void showErrorDialog(String message, String title) {
        message(message, title);
    }

    // ----- when you get priority -----

    @Override
    public boolean isUiSetToSkipPhase(PlayerView playerTurn, PhaseType phase) {
        boolean mine = playerTurn != null && playerTurn.getId() == humanId;
        return !(mine ? myStops : theirStops).contains(phase);
    }

    // ----- not needed without a window -----

    @Override protected void updateCurrentPlayer(PlayerView player) { }
    @Override public void openView(TrackableCollection<PlayerView> myPlayers) { }
    /** Forge calls this as you add attackers or blockers: send the board so the table shows them right away. */
    @Override public void showCombat() { Spectate.refresh(); }
    @Override public void flashIncorrectAction() { Spectate.emit(Map.of("type", "notice", "message", "That can't be done right now.")); }
    @Override public void alertUser() { }
    @Override public void finishGame() { }
    @Override public void setPanelSelection(CardView hostCard) { }
    @Override public void setCard(CardView card) { }
    @Override public void setPlayerAvatar(LobbyPlayer player, IHasIcon ihi) { }
    @Override public void setGameView(GameView gameView) { super.setGameView(gameView); }
}
