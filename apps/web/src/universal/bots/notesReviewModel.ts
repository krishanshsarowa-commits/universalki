import type { UniversalNoteReview } from "@t3tools/contracts";

const counted = (count: number, word: string) => (count > 0 ? [`${count} ${word}`] : []);

/** The notes bar's line: "Nova updated its notes: 2 added, 1 changed." */
export function reviewSummary(botName: string, review: UniversalNoteReview): string {
  if (review.status === "undone") return `${botName}'s note changes were undone.`;
  const parts = [
    ...counted(review.added.length, "added"),
    ...counted(review.changed.length, "changed"),
    ...counted(review.forgotten.length, "forgotten"),
  ];
  if (parts.length === 0) {
    return `${botName} thinks how it did this is worth saving as a skill${review.skill ? `: ${review.skill.why}` : "."}`;
  }
  return `${botName} updated its notes: ${parts.join(", ")}.`;
}
