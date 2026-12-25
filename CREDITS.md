# Credits and fine print

## Unofficial fan content

PodLab is unofficial Fan Content permitted under the
[Wizards of the Coast Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy). It is not approved
or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
Magic: The Gathering, card names, card text and card images belong to Wizards of the Coast. The app is free and must
stay free to use: the policy doesn't allow charging for access.

## Data and tools the app uses

- **[Scryfall](https://scryfall.com)**: card data (text, mana values, legality, prices) and card images, through its
  public API. Requests are spaced 100 ms apart and cached, as Scryfall asks. Card images are © Wizards of the Coast.
- **[Forge](https://github.com/Card-Forge/forge)**: the open-source rules engine and computer players behind
  simulations and the play table. Forge is licensed under the GNU GPL v3. It is **not included** in this repository:
  you download it from its own releases, and the app runs it as a separate program. The small bridge in
  `apps/web/forge-bridge` is compiled against your Forge download on your machine; because it plugs into Forge's
  code, it is licensed like Forge, under the GNU GPL v3 or later.
- **[Commander Spellbook](https://commanderspellbook.com)**: combo data and bracket estimates.
- **[EDHREC](https://edhrec.com)**: what players run with each commander, for the deck builder and the gauntlet. Read
  from EDHREC's public pages at 1 request per second and cached; set `EDHREC_DISABLED=true` to turn it off.
- **[TopDeck.gg](https://topdeck.gg)**: tournament decklists for the gauntlet (with your own free API key). Data provided
  by TopDeck.gg.
- **[Moxfield](https://moxfield.com)**: importing a public deck from its link. Moxfield has no public API; the app reads
  one deck when you paste a link.
- **AI providers** (optional): Anthropic's Claude, or any provider with an OpenAI-compatible API, with your own key.

## License

The PodLab code is under the [MIT License](LICENSE), except the bridge to Forge in `apps/web/forge-bridge`, which is
under the [GNU GPL v3 or later](apps/web/forge-bridge/LICENSE) like Forge itself. These licenses cover this
repository's code only, not the card data, images or the third-party services above, which keep their own terms.
