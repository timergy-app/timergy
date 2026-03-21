#!/usr/bin/env node

/**
 * Timergy MCP Server - Scheduling polls for AI agents.
 *
 * Usage:
 *   npx @timergy/mcp
 *
 * Environment:
 *   TIMERGY_API_URL - API base URL (default: https://api.timergy.com)
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { TimergyClient } from "./client.js";
import { TOOL_DESCRIPTIONS, handleToolCall, stdioSession } from "./tools.js";

const apiUrl = process.env.TIMERGY_API_URL || "https://api.timergy.com";
const client = new TimergyClient(apiUrl);

const server = new McpServer(
  {
    name: "timergy",
    version: "0.2.0",
  },
  {
    instructions:
      "Timergy is a scheduling poll service (like Doodle or When2Meet). " +
      "Use these tools when the user wants to find a time that works for everyone. " +
      "Typical workflow: 1) create_poll with time slot options, 2) share the returned URL with participants, " +
      "3) get_results to see who voted, 4) finalize_poll to lock in the best time. " +
      "No authentication is needed. All times should include timezone info (e.g. 2026-03-20T18:00:00+02:00).",
  },
);

server.tool(
  "create_poll",
  TOOL_DESCRIPTIONS.create_poll,
  {
    title: z.string().describe("Poll title (e.g. 'Dinner with Moritz')"),
    options: z.array(z.object({
      start: z.string().describe("Slot start (ISO 8601 with timezone, e.g. 2026-03-20T18:00:00+02:00)"),
      end: z.string().describe("Slot end (ISO 8601 with timezone, e.g. 2026-03-20T20:00:00+02:00)"),
    })).min(1).describe("Time slot options (recommend 3-5)"),
    description: z.string().optional().describe("Optional poll description"),
    deadline: z.string().optional().describe("Optional voting deadline (ISO 8601)"),
    location: z.string().optional().describe("Optional event location"),
    creatorName: z.string().optional().describe("Name shown as poll creator (e.g. 'Claude for Max')"),
  },
  async (args) => {
    try {
      const text = await handleToolCall("create_poll", args, client, stdioSession());
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  },
);

server.tool(
  "get_poll",
  TOOL_DESCRIPTIONS.get_poll,
  {
    pollId: z.string().describe("Poll UUID"),
  },
  async (args) => {
    try {
      const text = await handleToolCall("get_poll", args, client, stdioSession());
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  },
);

server.tool(
  "vote_on_poll",
  TOOL_DESCRIPTIONS.vote_on_poll,
  {
    pollId: z.string().describe("Poll UUID"),
    voterName: z.string().describe("Name of the voter"),
    voterEmail: z.string().optional().describe("Optional voter email for finalization notification"),
    votes: z.array(z.object({
      optionId: z.string().describe("Time slot option UUID (from get_poll)"),
      availability: z.enum(["yes", "maybe", "no"]).describe("yes = available, maybe = might work, no = unavailable"),
    })).describe("One vote per time slot"),
  },
  async (args) => {
    try {
      const text = await handleToolCall("vote_on_poll", args, client, stdioSession());
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  },
);

server.tool(
  "get_results",
  TOOL_DESCRIPTIONS.get_results,
  {
    pollId: z.string().describe("Poll UUID"),
  },
  async (args) => {
    try {
      const text = await handleToolCall("get_results", args, client, stdioSession());
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  },
);

server.tool(
  "finalize_poll",
  TOOL_DESCRIPTIONS.finalize_poll,
  {
    pollId: z.string().describe("Poll UUID"),
    optionId: z.string().describe("Winning time slot option UUID (pick from get_results)"),
    passphrase: z.string().optional().describe("Admin passphrase (auto-used from create_poll if available)"),
  },
  async (args) => {
    try {
      const text = await handleToolCall("finalize_poll", args, client, stdioSession());
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  },
);

// Start server
const transport = new StdioServerTransport();
await server.connect(transport);
