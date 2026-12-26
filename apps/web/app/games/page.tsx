import { GameLogs } from "@/components/GameLogs";
import { RunningGames } from "@/components/RunningGames";

export const metadata = { title: "Games in progress" };

export default function GamesPage() {
  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Games</h1>
        <p className="text-sm text-[var(--muted)]">
          Games keep running when you close their page. Open one to go back to it, or stop it to free a slot (two games can run at once).
        </p>
      </div>
      <RunningGames />
      <GameLogs />
    </div>
  );
}
