import { describe, expect, it, vi } from 'vitest'
import type { Memory } from '../../shared/model'
import { type ChangeJournal, uploadJournalPhotos } from './uploadPhotos'

const image = (name: string) => new File([name], name, { type: 'image/jpeg' })
const compress = async (file: File) => file

describe('journal photo uploads', () => {
  it('saves each entry with its photo and counts only confirmed writes in a mixed batch', async () => {
    const files = [image('first.jpg'), image('failed.jpg'), image('last.jpg')]
    const note: Memory = { id: 'note', kind: 'note', text: 'Meanwhile', at: '2026-12-01T12:00:00Z' }
    let current: Memory[] = []
    const added: string[] = []
    const save: ChangeJournal = async (change, photo) => {
      if (!photo) throw new Error('Missing attachment')
      if (photo.file === files[1]) {
        current = [...current, note]
        return false
      }
      current = change(current)
      added.push(photo.memoryId)
      expect(current[current.length - 1]).toMatchObject({ id: photo.memoryId, kind: 'photo' })
      return true
    }

    expect(await uploadJournalPhotos(files, compress, save)).toBe('2 of 3 photos saved. Could not confirm a save for failed.jpg.')
    expect(current.map(memory => memory.id)).toEqual([added[0], note.id, added[1]])
  })

  it('reports decoding and network failures without reporting a successful upload', async () => {
    const files = [image('corrupt.jpg'), image('offline.jpg')]
    const decode = async (file: File) => {
      if (file === files[0]) throw new Error('Image decoding failed')
      return file
    }
    const save = vi.fn<ChangeJournal>().mockRejectedValue(new Error('Network unavailable'))
    expect(await uploadJournalPhotos(files, decode, save)).toBe('0 of 2 photos saved. Could not confirm a save for corrupt.jpg, offline.jpg.')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('reports success after the write completes', async () => {
    expect(await uploadJournalPhotos([image('saved.jpg')], compress, async () => true)).toBe('1 photo added')
  })
})
