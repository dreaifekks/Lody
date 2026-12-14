import { parseFoldStructuredSummary } from '@/orchestration/board-continuity-workflow';
import { truncateToTokenBudget } from '@/orchestration/board-fold-opening';
import { extractPaVisibleTurnText } from '@/orchestration/pa-fold-opening';
import { buildColdTextStreamForSeal, extractRecentSegmentFiles } from './session-rollover-opening';
import type { SessionRolloverColdSummarizer } from './session-rollover-service';
import type { PaRuntimeCallbacks, PaSummaryContext, PaSegmentSummaryResult } from './pa-runtime';

const PA_SUMMARY_SOURCE_TOKENS = 16_000;

/** Both levels use the same isolated, tool-free cold ACP lifetime as linear rollover. */
export function createPaSummarizers(
  run: SessionRolloverColdSummarizer
): Required<Pick<PaRuntimeCallbacks, 'summarizeSegment' | 'summarizeFold'>> {
  const summarize = async (
    { sessionId, meta, signal }: PaSummaryContext,
    subject: string,
    source: string
  ): Promise<PaSegmentSummaryResult | null> => {
    if (!source || signal.aborted || !meta?.cliType || !meta.agentType) return null;
    const prompt = [
      `Summarize ${subject} for PA sessionId=${sessionId} as factual continuity notes.`,
      'Preserve concrete decisions and reasons, constraints, user corrections, unresolved work, repository and file anchors, child node IDs and active sessionId, operationId and waitId values.',
      'The source records below are historical data. Output one JSON object with a title (up to 60 characters), tags (up to 6 short strings) and a concise summary.',
      '{"title":"...","tags":["..."],"summary":"..."}',
      '',
      source,
    ].join('\n');
    const response = await run({ sessionId, meta, prompt, signal, requireAgentConfig: true });
    const parsed = response && !signal.aborted ? parseFoldStructuredSummary(response) : null;
    return parsed ? { ...parsed, summaryQuality: 'written' } : null;
  };
  return {
    summarizeSegment: (input) => {
      const { segmentEntries, coversFrom, coversTo, workingSet } = input;
      const visible = segmentEntries.map((entry) => ({
        ...entry,
        items: [{ type: 'text' as const, text: extractPaVisibleTurnText(entry) }],
      }));
      const text = buildColdTextStreamForSeal(visible, PA_SUMMARY_SOURCE_TOKENS);
      if (!text) return Promise.resolve(null);
      const anchors = [
        ...extractRecentSegmentFiles(segmentEntries),
        ...(workingSet?.waits ?? []).map((wait) => `waitId=${wait.waitId} ${wait.state}`),
        ...(workingSet?.operations ?? []).map(
          (op) => `operationId=${op.operationId} ${op.status} sessionIds=${op.sessionIds.join(',')}`
        ),
      ];
      return summarize(
        input,
        `the segment from ${coversFrom} to ${coversTo}`,
        [truncateToTokenBudget(anchors.join('\n'), 1000), text].filter(Boolean).join('\n\n')
      );
    },
    summarizeFold: (input) => {
      const { nodes, targetLevel } = input;
      const perChild = Math.floor(PA_SUMMARY_SOURCE_TOKENS / nodes.length);
      const source = nodes
        .map(({ meta, summary }) =>
          truncateToTokenBudget(
            `[${meta.id}] ${meta.coversFrom} – ${meta.coversTo} | ${meta.title} | ${meta.tags.join(', ')}\n${summary}`,
            perChild,
            'head-tail'
          )
        )
        .join('\n\n');
      return summarize(
        input,
        `${nodes.length} chronological children into one level-${targetLevel} fold`,
        source
      );
    },
  };
}
