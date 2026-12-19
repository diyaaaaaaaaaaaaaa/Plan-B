import {
  CreateScheduleCommand,
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
  UpdateScheduleCommand,
  type CreateScheduleCommandInput,
} from '@aws-sdk/client-scheduler';
import { rateExpression, scheduleName } from '@fogmode/core';

export interface SchedulerConfig {
  group: string;
  /** The poller Lambda's own ARN. */
  targetArn: string;
  /** Role EventBridge Scheduler assumes to invoke the poller. */
  roleArn: string;
}

export function schedulerAdapter(c: SchedulerConfig, client = new SchedulerClient({})) {
  const params = (
    journeyId: string,
    o: { rateMin: number; startMs?: number; endMs: number },
  ): CreateScheduleCommandInput => ({
    Name: scheduleName(journeyId),
    GroupName: c.group,
    ScheduleExpression: rateExpression(o.rateMin),
    FlexibleTimeWindow: { Mode: 'OFF' },
    StartDate: o.startMs ? new Date(o.startMs) : undefined,
    EndDate: new Date(o.endMs),
    State: 'ENABLED',
    Target: {
      Arn: c.targetArn,
      RoleArn: c.roleArn,
      Input: JSON.stringify({ action: 'poll', journeyId }),
      RetryPolicy: { MaximumRetryAttempts: 0 }, // the next tick is minutes away; do not double-poll
    },
  });
  return {
    /** UpdateSchedule replaces the whole definition, so callers always pass the full set. */
    async upsert(journeyId: string, o: { rateMin: number; startMs?: number; endMs: number }) {
      try {
        await client.send(new UpdateScheduleCommand(params(journeyId, o)));
      } catch (e) {
        if (!(e instanceof ResourceNotFoundException)) throw e;
        await client.send(new CreateScheduleCommand(params(journeyId, o)));
      }
    },
    async remove(journeyId: string) {
      try {
        await client.send(
          new DeleteScheduleCommand({ Name: scheduleName(journeyId), GroupName: c.group }),
        );
      } catch (e) {
        if (!(e instanceof ResourceNotFoundException)) throw e;
      }
    },
  };
}
