import type { Event } from '@my/app/types/events'
import { EventDurationCalculator } from '@my/app/utils/newsletter/event-duration'
import { EVENT_DURATION_RULES } from '@my/app/utils/newsletter/event-display-rules'

/**
 * The published events the newsletter lists this week (same duration rules as
 * the web Events page). Shared by the newsletter email and the Sunday
 * announcements doc (#376), so both list the same events.
 */
export async function fetchNewsletterEvents(): Promise<Event[]> {
  try {
    // Import the actual function that the /api/events/public route uses
    const { getPublishedEvents } = await import('@my/app/services/event-service')
    const events = await getPublishedEvents()

    // Apply EventDurationCalculator filtering (same rules as web UI)
    const currentDate = new Date()
    const filteredEvents = events.filter((event: Event) => {
      const rule = EVENT_DURATION_RULES[event.type]
      if (!rule) {
        console.warn(`[Newsletter Email] No duration rule for event type: ${event.type}`)
        return true // Include if no rule defined
      }

      const context = {
        event,
        rule,
        currentDate,
        firstIncludedDate: (event as any).newsletter?.firstIncludedDate
          ? new Date((event as any).newsletter.firstIncludedDate)
          : undefined
      }

      const result = EventDurationCalculator.shouldIncludeEvent(context)

      console.log(`[Newsletter Email] Event "${event.title}" (${event.type}):`, {
        shouldInclude: result.shouldInclude,
        reason: result.reason,
      })

      return result.shouldInclude
    })

    console.log(`[Newsletter Email] Filtered ${events.length} events down to ${filteredEvents.length}`)
    return filteredEvents
  } catch (error) {
    console.error('Failed to fetch events for newsletter:', error)
    return []
  }
}
