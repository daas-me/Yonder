import { currencySymbol, type Note } from '../../shared'

export default function NoteList({ notes, onOpen, onDismiss }: { notes: Note[]; onOpen?: (note: Note) => void; onDismiss?: (note: Note) => void }) {
  return (
    <ul className="divide-y divide-line2">
      {notes.map(note => (
        <li key={note.id} className="group relative">
          <button type="button" onClick={() => onOpen?.(note)} disabled={!onOpen} className="flex w-full items-start gap-3 rounded-xl p-2.5 pr-9 text-left transition enabled:hover:bg-ink/[.04]">
            <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${note.tone === 'alert' ? 'bg-clay/15 text-clay' : note.tone === 'warn' ? 'bg-[#c99a2e]/15 text-[#9b741e]' : 'bg-pine/10 text-pine'}`}>
              {note.kind === 'budget' || note.kind === 'spending' ? currencySymbol() : note.kind === 'soon' ? (
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                  <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" />
                </svg>
              ) : '✓'}
            </span>
            <span className="min-w-0">
              <span className={`block text-sm font-semibold leading-snug ${note.tone === 'alert' ? 'text-clay' : ''}`}>{note.title}</span>
              <span className="block truncate text-xs text-ink/55">{note.body}</span>
            </span>
          </button>
          {onDismiss && <button type="button" aria-label={`Dismiss ${note.title}`} title="Dismiss" onClick={() => onDismiss(note)} className="absolute right-2 top-2.5 flex h-6 w-6 items-center justify-center rounded-md text-ink/35 opacity-100 transition hover:bg-ink/5 hover:text-ink sm:opacity-0 group-hover:opacity-100 focus:opacity-100">×</button>}
        </li>
      ))}
    </ul>
  )
}
