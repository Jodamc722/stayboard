/**
 * "You're right to mention the mattress" concedes the defect as surely as "our fault" (Joy, 2026-12-12:
 * PT 1019 mattress, Arya 1705 pots). lintReply blocks one-key approve and autopost on it.
 */
const CONCEDE = /\byou(?:'|\u2019)?re (?:absolutely |completely |quite )?right (?:to (?:mention|point out|flag|raise|say)|that|about)\b|\byou are (?:absolutely |completely |quite )?right (?:to|that|about)\b/i

export const concedesDefect = (text: string): boolean => CONCEDE.test(String(text || ''))
