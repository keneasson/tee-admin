import { inviteProgramRepository } from '@my/app/provider/dynamodb/repositories/invite-program-repository'
import { speakerInviteRepository } from '@my/app/provider/dynamodb/repositories/speaker-invite-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import type { ScheduleTypeKey } from '@my/app/config/schedule-fields'
import type { InviteProgram } from '@my/app/provider/dynamodb/invite-program-types'

/** The ecclesia's invitation programs, read once per request (not once per cell). */
export async function loadPrograms(ecclesia: string): Promise<InviteProgram[]> {
  return inviteProgramRepository.listPrograms(ecclesia).catch(() => [])
}

export interface AcceptedBooking {
  programId: string
  inviteId?: string
  personId: string
  name: string
}

/** The accepted speaker booking behind a cell, if one holds it (docs §6). */
export async function acceptedBookingFor(
  ecclesia: string,
  kind: ScheduleTypeKey,
  field: string,
  date: string,
  programs: InviteProgram[]
): Promise<AcceptedBooking | null> {
  for (const p of programs) {
    if (!p.active || p.link?.scheduleId !== kind || p.link.field !== field) continue
    const booking = await speakerInviteRepository.getBooking(ecclesia, p.programId, date)
    if (!booking) continue
    const person = await personRepository.getById(booking.personId).catch(() => null)
    return {
      programId: p.programId,
      ...(booking.inviteId ? { inviteId: booking.inviteId } : {}),
      personId: booking.personId,
      name: person ? `${person.firstName} ${person.lastName}`.trim() : 'the speaker',
    }
  }
  return null
}

/**
 * Release a booking that has no invitation behind it (a swap made one for a
 * speaker the Sheet named). There is no invite to cancel and no email to send:
 * the booking is the lock, so it is deleted, exactly the booking half of what
 * the inviter's cancel does. Throws SpeakerWriteConflict if it changed meanwhile.
 */
export async function releaseBookingWithoutInvite(ecclesia: string, date: string, b: AcceptedBooking): Promise<void> {
  await speakerInviteRepository.commit([
    { kind: 'deleteBooking', ecclesia, type: b.programId, date, expect: { personId: b.personId, inviteId: null } },
  ])
}
