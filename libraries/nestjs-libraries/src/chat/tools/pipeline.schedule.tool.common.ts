import { BadRequestException } from '@nestjs/common';
import z from 'zod';
import { getFollowerToolContext } from '@gitroom/nestjs-libraries/chat/tools/follower.tool.common';

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const PIPELINE_SCHEDULE_MAX_SLOTS = 200;

export const pipelineScheduleSlotInputSchema = z.object({
  dayOfWeek: z
    .number()
    .int()
    .min(0)
    .max(6)
    .describe('0 = Sunday, 1 = Monday, … 6 = Saturday'),
  time: z
    .string()
    .regex(TIME_PATTERN)
    .describe("24-hour time in the pipeline's timezone, HH:mm, e.g. 17:40"),
});

export const pipelineScheduleSlotOutputSchema = z.object({
  dayOfWeek: z.number(),
  day: z.string(),
  time: z.string(),
});

export const pipelineScheduleOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  timezone: z.string(),
  active: z.boolean(),
  slotsPerWeek: z.number(),
  slots: z.array(pipelineScheduleSlotOutputSchema),
});

type StoredSlot = { dayOfWeek: number; minuteOfDay: number };

export const toPipelineScheduleSlots = (slots: StoredSlot[]) =>
  [...slots]
    .sort(
      (first, second) =>
        first.dayOfWeek - second.dayOfWeek ||
        first.minuteOfDay - second.minuteOfDay
    )
    .map(({ dayOfWeek, minuteOfDay }) => ({
      dayOfWeek,
      day: DAYS[dayOfWeek],
      time: `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(
        minuteOfDay % 60
      ).padStart(2, '0')}`,
    }));

export const fromPipelineScheduleSlots = (
  slots: Array<z.infer<typeof pipelineScheduleSlotInputSchema>>
): StoredSlot[] =>
  slots.map(({ dayOfWeek, time }) => {
    const [hours, minutes] = time.split(':').map(Number);
    return { dayOfWeek, minuteOfDay: hours * 60 + minutes };
  });

export const toPipelineSchedule = (pipeline: {
  id: string;
  name: string;
  timezone: string;
  active: boolean;
  scheduleSlots: StoredSlot[];
}) => ({
  id: pipeline.id,
  name: pipeline.name,
  timezone: pipeline.timezone,
  active: pipeline.active,
  slotsPerWeek: pipeline.scheduleSlots.length,
  slots: toPipelineScheduleSlots(pipeline.scheduleSlots),
});

/**
 * A schedule change needs a person signed in to the app. That keeps it out
 * of MCP, where no one is there to be asked first.
 */
export const requirePipelineScheduleWriteContext = (
  inputData: unknown,
  context: any
) => {
  const { organization, actor } = getFollowerToolContext(inputData, context);
  if (!actor?.userId) {
    throw new BadRequestException(
      'Pipeline schedule changes require an authenticated UI user'
    );
  }
  return { organization, actor };
};
