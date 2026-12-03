// Experiments run twice per participant (SPEC §1.1). An entry with "rounds" names the texts of each round by the
// parity of the participant number, so the order is counterbalanced:
//   "tenki": { "title": ..., "rounds": { "odd": ["kyotsu2025", "kyotsu2026"], "even": ["kyotsu2026", "kyotsu2025"] } }
// A session of round n is recorded under the experiment id "<group>-<n>-<text>" (e.g. "tenki-1-kyotsu2025"), so the
// round and the text are in every record that carries the experiment id. Pure: browser and Node.

// the participant number: the digits at the end of the participant id ("P07" -> 7), or null
export function participantNumber(pid) {
  const m = /(\d+)$/.exec(String(pid));
  return m ? Number(m[1]) : null;
}

// the experiment id of one round, or null when the participant id has no number or the round does not exist
// (`entry` is the group's entry of experiments.json)
export function roundExpId(group, entry, pid, round) {
  const g = entry, n = participantNumber(pid);
  if (!g || !g.rounds || n === null) return null;
  const text = g.rounds[n % 2 ? "odd" : "even"]?.[round - 1];
  return text ? `${group}-${round}-${text}` : null;
}

// the experiment behind an id: an entry of experiments.json, or a round of a group (the text's entry, with
// group / round / orderOf added). null when there is none.
export function resolveExperiment(all, expId) {
  if (Object.hasOwn(all, expId)) return all[expId];
  const m = /^(.+)-(\d+)-([^-]+)$/.exec(expId);
  if (!m || !Object.hasOwn(all, m[1]) || !Object.hasOwn(all, m[3])) return null;
  const [, group, r, text] = m, round = Number(r), rounds = all[group].rounds;
  const orders = Object.keys(rounds || {}).filter((k) => rounds[k][round - 1] === text);
  if (!orders.length) return null;
  return { ...all[text], group, round, orderOf: orders.join("/") };
}
