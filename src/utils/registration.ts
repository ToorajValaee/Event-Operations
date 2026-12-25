import type { EventItem, VendorRegistration } from '../types';
import { getEventStatus } from './shamsi';
export function eventContractText(event: EventItem) {
  return [event.contractTemplateText?.trim() || 'غرفه‌دار متعهد به رعایت استانداردهای ایمنی، نظم عمومی سالن و تحویل به موقع غرفه می‌باشد.', event.rulesAndInstructions?.trim()].filter(Boolean).join('\n\n');
}
export function eligibleEvents(events: EventItem[], registrations: VendorRegistration[]) {
  return events.filter(event => getEventStatus(event.shamsiStartDate,event.durationDays) !== 'past' && !registrations.some(reg => reg.eventId === event.id) && (event.activeRegistrationCount ?? event.vendorCount ?? 0) < event.maxBooths);
}
