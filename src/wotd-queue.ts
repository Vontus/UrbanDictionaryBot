// Manages the WOTD queue from the command line. See "WOTD queue" in CLAUDE.md.
import * as fs from "fs";
import { addToQueue, listQueue, removeFromQueue, saveVotes } from "./features/channel/queue";

const USAGE = `Usage:
  wotd-queue add < batch.json
  wotd-queue votes < votes.json
  wotd-queue list
  wotd-queue remove <defId>...`;

async function main([command, ...args]: string[]): Promise<void> {
  // The default folder would silently create a new, empty database.
  if (process.env.DATA_PATH == null) throw new Error("DATA_PATH is not defined");

  if (command === "add" && args.length === 0) {
    const problems = await addToQueue(JSON.parse(fs.readFileSync(0, "utf8")));
    if (problems.length > 0) throw new Error(`Nothing was saved:\n${problems.join("\n")}`);
    console.log("Batch saved");
  } else if (command === "votes" && args.length === 0) {
    const problems = saveVotes(JSON.parse(fs.readFileSync(0, "utf8")));
    if (problems.length > 0) throw new Error(`Nothing was saved:\n${problems.join("\n")}`);
    console.log("Votes saved");
  } else if (command === "list" && args.length === 0) {
    for (const { defId, word, date, expires, gif, status, upvotes, downvotes } of listQueue()) {
      console.log([
          date ?? (expires != null ? `until ${expires}` : "any day"),
          status.padEnd(8),
          defId,
          word,
          upvotes != null ? `+${upvotes} -${downvotes}` : "",
          gif ?? "",
        ]
          .join("  ")
          .trimEnd());
    }
  } else if (command === "remove" && args.length > 0) {
    for (const id of args) {
      console.log(`${id}: ${removeFromQueue(Number(id)) ? "removed" : "not in the queue"}`);
    }
  } else {
    throw new Error(USAGE);
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
