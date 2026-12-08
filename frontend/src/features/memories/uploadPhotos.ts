import type { Memory } from '../../shared/model'
import { uid } from '../../shared/utils'

export type ChangeJournal = (
  change: (memories: Memory[]) => Memory[],
  photo?: { memoryId: string; file: Blob },
) => Promise<boolean>

export async function uploadJournalPhotos(
  files: File[],
  compress: (file: File) => Promise<Blob>,
  changeJournal: ChangeJournal,
) {
  const failed: string[] = []
  for (const file of files) {
    try {
      const jpeg = await compress(file)
      const memory: Memory = { id: uid() + uid(), kind: 'photo', text: '', at: new Date().toISOString() }
      const saved = await changeJournal(current => [...current, memory], { memoryId: memory.id, file: jpeg })
      if (saved) continue
    } catch {
      // A decoding or upload failure in one file should not skip the rest of the selection.
    }
    failed.push(file.name)
  }

  const count = files.length - failed.length
  if (!failed.length) return `${count} photo${count === 1 ? '' : 's'} added`
  return `${count} of ${files.length} photo${files.length === 1 ? '' : 's'} saved. Could not confirm a save for ${failed.join(', ')}.`
}
