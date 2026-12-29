import { UdDefinition } from "../definitions/definition";
import { getDatabase } from "../../database";

export async function saveSentChannelDef({ defId, word }: UdDefinition): Promise<void> {
  getDatabase()
    .db.prepare("INSERT OR IGNORE INTO sent_defs (def_id, word, sent_at) VALUES (?, ?, ?)")
    .run(defId, word, new Date().toISOString());
}

export async function getFirstUnsentDef(defs: UdDefinition[]): Promise<UdDefinition | undefined> {
  const find = getDatabase().db.prepare("SELECT 1 FROM sent_defs WHERE def_id = ?");
  return defs.find((def) => find.get(def.defId) === undefined);
}
