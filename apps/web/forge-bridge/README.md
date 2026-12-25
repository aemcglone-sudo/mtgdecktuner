# PodLab's bridge to Forge

This folder is the small Java program that lets PodLab run games inside [Forge](https://github.com/Card-Forge/forge):
the play table, the play tester and watching games live. It plugs into Forge's own code, so it is licensed like Forge,
under the **GNU General Public License v3 or later** (see [LICENSE](LICENSE)). The rest of PodLab is under the MIT
License (see the repository's top-level LICENSE).

Forge itself is not included. The app compiles this source against the Forge you downloaded, on your own machine,
the first time you start a game (Java 17 or newer).
