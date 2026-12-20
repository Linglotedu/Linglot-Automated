Report for {{month}} ({{from}} to {{to}}{{#if partial}}, up to now{{/if}}), under Điều 17 and 18. I list only what was recorded; there is no amount of money in this report.
{{#each gvs}}
GV{{#if name}} {{name}}{{/if}}{{#if classes}}, class {{classes}}{{/if}}:
- Lessons: {{held}} held, {{cancelled}} cancelled.
- Zoom link late: {{linkC}} confirmed, {{linkP}} pending. Lesson report late: {{reportC}} confirmed, {{reportP}} pending.
- Weekly plan late: {{planC}} confirmed, {{planP}} pending. Weekly stats late: {{statsC}} confirmed, {{statsP}} pending.
- Other items recorded: {{otherC}} confirmed, {{otherP}} pending.
- Grading: {{batches}} batches approved{{#if batches}}, on average {{avgHours}} hours from the first work to approval{{/if}}. Hand-graded turns: {{turnsDone}} done of {{turns}}.
- Test cycles finished: {{cycles}}. Students followed: {{raised}} new, {{closed}} closed. Parent messages still waiting for a person: {{waiting}}.
{{/each}}
Whole centre: {{totalHeld}} lessons held, {{totalCancelled}} cancelled; late items {{totalLateC}} confirmed, {{totalLateP}} pending; {{totalBatches}} grading batches approved; hand-graded turns {{totalTurnsDone}} done of {{totalTurns}}; {{totalCycles}} test cycles finished; students followed {{totalRaised}} new, {{totalClosed}} closed; {{totalWaiting}} parent messages waiting.
{{#if aiKnown}}AI: {{aiPercent}}% of the month's limit used.
{{/if}}{{#if aiUnknown}}AI: no figure for the share of the limit used.
{{/if}}"Đạt đầu ra" (reaching the target): not counted yet (not defined).
"Pending" means the management has not decided yet; items they dismissed are not counted.
