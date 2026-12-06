import type { EnvironmentId, UniversalLearnedNote } from "@t3tools/contracts";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalBotEditLearnedNote, universalBotLearnedNotes } from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";

const NOTE_MAX = 300;

/**
 * In Bot settings: what the memory review learned from the bot's chats, and how websites work from
 * its own browsing. Editing a note makes it the person's, which the review never changes.
 */
export function LearnedNotes({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const list = useAtomCommand(universalBotLearnedNotes, { reportFailure: false });
  const edit = useAtomCommand(universalBotEditLearnedNote, { reportFailure: false });
  const [notes, setNotes] = useState<ReadonlyArray<UniversalLearnedNote> | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState("");

  const open = async () => {
    setMessage("");
    setLoadFailed(false);
    const result = await list({ environmentId, input: { botId: bot.id } });
    if (result._tag === "Success") setNotes(result.value.notes);
    else {
      setLoadFailed(true);
      setMessage("These notes couldn't be read.");
    }
  };

  const change = async (id: string, text: string | null, done: string) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const result = await edit({ environmentId, input: { botId: bot.id, id, text } });
    setBusy(false);
    if (result._tag === "Success") {
      setNotes(result.value.notes);
      setEditing(null);
      setMessage(done);
    } else {
      setMessage(failureMessage(result.cause, "This note couldn't be saved. Try again."));
    }
  };

  return (
    <section className="space-y-2" aria-label="Learned notes">
      <h3 className="text-sm font-medium">Learned notes</h3>
      <p className="text-sm text-muted-foreground">
        Now and then UniversalKi reads {bot.name}'s quiet chats and keeps what's worth knowing next
        time, including how websites work from its own browsing. A note you edit becomes yours, and
        is never changed for you.
      </p>
      {notes === null ? (
        <Button type="button" size="sm" variant="outline" onClick={() => void open()}>
          View learned notes
        </Button>
      ) : notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing learned yet.</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((note) => (
            <li key={note.id} className="space-y-1 rounded-lg border p-2 text-sm">
              {editing?.id === note.id ? (
                <>
                  <textarea
                    aria-label="Note text"
                    className={cn(fieldClass, "min-h-16 text-sm")}
                    value={editing.text}
                    maxLength={NOTE_MAX}
                    onChange={(event) => setEditing({ id: note.id, text: event.target.value })}
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy || editing.text.trim() === ""}
                      onClick={() => void change(note.id, editing.text, "Saved.")}
                    >
                      Save note
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words">{note.text}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {note.site ? <span>About {note.site}</span> : null}
                    {note.origin === "you" ? <span>Yours</span> : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      aria-label={`Edit note: ${note.text}`}
                      onClick={() => setEditing({ id: note.id, text: note.text })}
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      aria-label={`Delete note: ${note.text}`}
                      onClick={() => void change(note.id, null, "Deleted.")}
                    >
                      Delete
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {message ? (
        <div className="flex items-center gap-2">
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
          {loadFailed ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void open()}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
