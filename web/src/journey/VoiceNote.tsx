import { useEffect, useState } from 'react';
import { getVoiceNotes, type VoiceNote as Note } from './api';
import { istDateTime, STATE_LABEL } from './format';

/** The latest Hindi voice note for a journey (made for likely-missed and cancelled alerts). */
export function VoiceNote({ journeyId, refreshKey }: { journeyId: string; refreshKey: string }) {
  const [note, setNote] = useState<Note | null>(null);
  useEffect(() => {
    let gone = false;
    getVoiceNotes(journeyId)
      .then((r) => !gone && setNote(r.notes[0] ?? null))
      .catch(() => !gone && setNote(null)); // no player is better than an error box here
    return () => {
      gone = true;
    };
  }, [journeyId, refreshKey]);
  if (!note) return null;
  return (
    <div className="voice">
      <p>
        🔊 <strong>Hindi voice note</strong>{' '}
        <span className="muted small">
          ({STATE_LABEL[note.state]}, {istDateTime(note.at)} IST)
        </span>
      </p>
      <audio controls preload="none" src={note.url}>
        <a href={note.url}>Download the voice note</a>
      </audio>
    </div>
  );
}
