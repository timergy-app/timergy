/**
 * MCP tool definitions for Timergy.
 */

import { z } from "zod";
import type { TimergyClient } from "./client.js";
import { randomUUID } from "crypto";

// Session state: remember passphrases and voter tokens across tool calls.
// For stdio (one process per user), use the singleton from stdioSession().
// For HTTP (stateless), callers MUST create fresh maps per request via createSessionState().
export interface SessionState {
  passphraseMap: Map<string, string>;
  voterTokenMap: Map<string, string>;
}

// Singleton for stdio mode (one process = one user, safe to share)
let _stdioSession: SessionState | null = null;
export function stdioSession(): SessionState {
  if (!_stdioSession) _stdioSession = { passphraseMap: new Map(), voterTokenMap: new Map() };
  return _stdioSession;
}

export function createSessionState(): SessionState {
  return {
    passphraseMap: new Map(),
    voterTokenMap: new Map(),
  };
}

export const TOOL_DESCRIPTIONS = {
  create_poll:
    "Create a Timergy scheduling poll (like Doodle) where participants vote on preferred time slots. " +
    "Provide a title and at least 2-5 time slot options with ISO 8601 date-times (include timezone, e.g. 2026-03-20T18:00:00+02:00 or use UTC with Z suffix). " +
    "Returns a shareable URL to send to participants and a passphrase for admin access. " +
    "The passphrase is automatically remembered for finalize_poll. " +
    "Workflow: create_poll -> share URL -> wait for votes -> get_results -> finalize_poll.",

  get_poll:
    "Get poll metadata and time slot options (but NOT votes). " +
    "Returns title, status, deadline, location, and all available time slots with their option IDs. " +
    "Use this to retrieve optionId values needed for vote_on_poll or finalize_poll. " +
    "To see who voted, use get_results instead.",

  vote_on_poll:
    "Submit votes on a Timergy poll. First call get_poll to retrieve the available optionId values. " +
    "Each vote maps an optionId to an availability: 'yes' (available), 'maybe' (might work), or 'no' (unavailable). " +
    "A unique voter token is auto-generated per voter name. Resubmitting with the same voter name updates previous votes.",

  get_results:
    "Get voting results for a Timergy poll, showing who voted yes/maybe/no for each time slot. " +
    "Use this after participants have voted to see which slot has the most availability. " +
    "To finalize, pick the optionId with the most 'yes' votes and call finalize_poll.",

  finalize_poll:
    "Finalize a poll by picking the winning time slot. Call get_results first to find the best optionId. " +
    "Uses the passphrase auto-saved from create_poll. If the MCP server was restarted since poll creation, provide the passphrase manually. " +
    "This locks the poll and notifies participants who provided an email.",
};

export async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  client: TimergyClient,
  session: SessionState,
): Promise<string> {
  const passphraseMap = session.passphraseMap;
  const voterTokenMap = session.voterTokenMap;
  switch (name) {
    case "create_poll": {
      const input = z.object({
        title: z.string(),
        options: z.array(z.object({ start: z.string(), end: z.string() })).min(1),
        description: z.string().optional(),
        deadline: z.string().optional(),
        location: z.string().optional(),
        creatorName: z.string().optional(),
      }).parse(args);

      const result = await client.createPoll(input);
      passphraseMap.set(result.id, result.passphrase);

      return JSON.stringify({
        pollId: result.id,
        title: result.title,
        url: result.url,
        passphrase: result.passphrase,
        options: result.options,
        expiresAt: result.expiresAt,
        note: "Share the URL with participants. The passphrase is saved for finalization.",
      }, null, 2);
    }

    case "get_poll": {
      const { pollId } = z.object({ pollId: z.string() }).parse(args);
      const [poll, options] = await Promise.all([
        client.getPoll(pollId),
        client.getOptions(pollId),
      ]);

      return JSON.stringify({
        ...poll,
        options,
      }, null, 2);
    }

    case "vote_on_poll": {
      const input = z.object({
        pollId: z.string(),
        voterName: z.string(),
        voterEmail: z.string().optional(),
        votes: z.array(z.object({
          optionId: z.string(),
          availability: z.enum(["yes", "maybe", "no"]),
        })),
      }).parse(args);

      // Reuse or generate voterToken per voter name
      const tokenKey = `${input.pollId}:${input.voterName}`;
      let voterToken = voterTokenMap.get(tokenKey);
      if (!voterToken) {
        voterToken = randomUUID();
        voterTokenMap.set(tokenKey, voterToken);
      }

      await client.vote(input.pollId, {
        voterName: input.voterName,
        voterToken,
        voterEmail: input.voterEmail,
        votes: input.votes,
      });

      return JSON.stringify({
        success: true,
        voterName: input.voterName,
        votesSubmitted: input.votes.length,
      }, null, 2);
    }

    case "get_results": {
      const { pollId } = z.object({ pollId: z.string() }).parse(args);
      const [poll, options, votes] = await Promise.all([
        client.getPoll(pollId),
        client.getOptions(pollId),
        client.getResults(pollId),
      ]);

      // Group votes by option
      const grouped = new Map<string, { option: typeof options[0]; yes: string[]; maybe: string[]; no: string[] }>();
      for (const opt of options) {
        grouped.set(opt.id, { option: opt, yes: [], maybe: [], no: [] });
      }
      for (const v of votes) {
        const group = grouped.get(v.optionId);
        if (!group) continue;
        const name = v.voterName || "Anonymous";
        if (v.availability === "yes") group.yes.push(name);
        else if (v.availability === "maybe") group.maybe.push(name);
        else if (v.availability === "no") group.no.push(name);
      }

      const summary = Array.from(grouped.values()).map((g) => ({
        optionId: g.option.id,
        start: g.option.start,
        end: g.option.end,
        yesCount: g.yes.length,
        maybeCount: g.maybe.length,
        noCount: g.no.length,
        yesVoters: g.yes,
        maybeVoters: g.maybe,
        noVoters: g.no,
      }));

      return JSON.stringify({
        pollId,
        title: poll.title,
        status: poll.status,
        finalizedOptionId: poll.finalizedOptionId,
        results: summary,
      }, null, 2);
    }

    case "finalize_poll": {
      const input = z.object({
        pollId: z.string(),
        optionId: z.string(),
        passphrase: z.string().optional(),
      }).parse(args);

      const passphrase = input.passphrase || passphraseMap.get(input.pollId);
      if (!passphrase) {
        return JSON.stringify({
          error: "No passphrase available. Provide the passphrase that was returned when the poll was created.",
        });
      }

      const adminToken = await client.getAdminToken(input.pollId, passphrase);
      const result = await client.finalize(input.pollId, input.optionId, adminToken);

      return JSON.stringify({
        success: true,
        pollId: result.id,
        title: result.title,
        status: result.status,
        finalizedOption: result.finalizedOption,
      }, null, 2);
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}
