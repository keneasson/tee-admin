import type { PersonRecord } from '@my/app/provider/dynamodb/types'
import { deriveOfficeFlags, officeRepository } from '@my/app/provider/dynamodb/repositories/office-repository'
import { getEcclesiaByName } from './dynamodb/locations'

export type PersonWithOffices = PersonRecord & { holdsRepOffice?: boolean }

/**
 * Add the Recording Brother / Rep designations a person holds through OFFICES
 * of their own ecclesia, so the narrow RB-or-Rep gate (`canSendSpeakerInvite`)
 * recognises office holders, not only the older stored `isRecordingBrother`
 * mark. The stored mark still counts; an office only ever ADDS a designation.
 *
 * Only offices of the person's OWN ecclesia count: the gate already requires
 * the request's ecclesia to be theirs, so an office elsewhere must not grant it.
 * On any lookup error the person is returned unchanged (the stored mark decides).
 */
export async function withOfficeDesignations(person: PersonRecord): Promise<PersonWithOffices> {
  if (!person.personId || !person.ecclesia) return person
  try {
    const [held, own] = await Promise.all([
      officeRepository.listOfficesHeldBy(person.personId),
      getEcclesiaByName(person.ecclesia),
    ])
    const ownId = own?.ecclesiaId
    if (!ownId) return person
    const flags = deriveOfficeFlags(held)
    return {
      ...person,
      isRecordingBrother: person.isRecordingBrother === true || flags.recordingBrotherOf.includes(ownId),
      holdsRepOffice: flags.repOf.includes(ownId),
    }
  } catch (error) {
    console.error('offices: could not read office designations; using the stored person flags', error)
    return person
  }
}
