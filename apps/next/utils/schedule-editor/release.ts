import { inviteProgramRepository } from '@my/app/provider/dynamodb/repositories/invite-program-repository'
import { speakerInviteRepository } from '@my/app/provider/dynamodb/repositories/speaker-invite-repository'
import { personRepository } from '@my/app/provider/dynamodb/repositories/person-repository'
import type { ScheduleTypeKey } from '@my/app/config/schedule-fields'

/** The accepted speaker booking behind a cell, if one holds it (docs §6). */
export async function acceptedBookingFor(
  ecclesia: string,
  kind: ScheduleTypeKey,
  field: string,
  date: string
): Promise<{ inviteId?: string; personId: string; name: string } | null> {
  const programs = await inviteProgramRepository.listPrograms(ecclesia).catch(() => [])
  for (const p of programs) {
    if (!p.active || p.link?.scheduleId !== kind || p.link.field !== field) continue
    const booking = await speakerInviteRepository.getBooking(ecclesia, p.programId, date)
    if (!booking) continue
    const person = await personRepository.getById(booking.personId).catch(() => null)
    return {
      ...(booking.inviteId ? { inviteId: booking.inviteId } : {}),
      personId: booking.personId,
      name: person ? `${person.firstName} ${person.lastName}`.trim() : 'the speaker',
    }
  }
  return null
}
