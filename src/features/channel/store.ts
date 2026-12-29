import { UdDefinition } from "../definitions/definition";
import { getDatabase } from "../../database";

export async function saveSentChannelDef({ defId, word }: UdDefinition): Promise<void> {
  getDatabase()
    .db.prepare("INSERT OR IGNORE INTO sent_defs (def_id, word, sent_at) VALUES (?, ?, ?)")
    .run(defId, word, new Date().toISOString());
}

/** The definition with the shortest text among those never posted. */
export async function getShortestUnsentDef(
  defs: UdDefinition[],
): Promise<UdDefinition | undefined> {
  const find = getDatabase().db.prepare("SELECT 1 FROM sent_defs WHERE def_id = ?");
  const length = (def: UdDefinition): number => def.definition.length + def.example.length;
  return defs
    .filter((def) => find.get(def.defId) === undefined)
    .sort((a, b) => length(a) - length(b))[0];
}
