/**
 * HTTP client for the Timergy Open API.
 * Uses native fetch() (Node 18+).
 */

export interface CreatePollInput {
  title: string;
  options: Array<{ start: string; end: string }>;
  description?: string;
  deadline?: string;
  location?: string;
  creatorName?: string;
}

export interface PollOption {
  id: string;
  start: string;
  end: string;
}

export interface CreatePollResult {
  id: string;
  title: string;
  description: string | null;
  url: string;
  passphrase: string;
  options: PollOption[];
  expiresAt: string;
  createdAt: string;
}

export interface Poll {
  id: string;
  title: string;
  description: string | null;
  status: string;
  deadline: string | null;
  location: string | null;
  finalizedOptionId: string | null;
  url: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Vote {
  id: string;
  optionId: string;
  availability: string;
  voterName: string | null;
  createdAt: string;
}

export interface VoteInput {
  voterName: string;
  voterToken: string;
  voterEmail?: string;
  votes: Array<{ optionId: string; availability: "yes" | "maybe" | "no" }>;
}

export interface FinalizeResult {
  id: string;
  title: string;
  status: string;
  finalizedOptionId: string;
  finalizedOption: { id: string; start: string; end: string };
}

export class TimergyClient {
  constructor(private baseUrl: string = "https://api.timergy.com") {}

  private async request<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const requestHeaders: Record<string, string> = { ...headers };
    if (body) requestHeaders["Content-Type"] = "application/json";

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: requestHeaders,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });

    let data: T & { error?: string };
    try {
      data = await res.json() as T & { error?: string };
    } catch {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status} ${res.statusText}`);
    }
    return data;
  }

  async createPoll(input: CreatePollInput & { source?: string }): Promise<CreatePollResult> {
    const result = await this.request<CreatePollResult>("POST", "/api/open/polls", { ...input, source: input.source || "mcp" });
    // Ensure URL is present; only override if it looks suspicious (not HTTPS and not localhost)
    if (!result.url) {
      result.url = `https://timergy.com/en/polls/${result.id}`;
    } else if (!result.url.startsWith("https://") && !result.url.startsWith("http://localhost")) {
      result.url = `https://timergy.com/en/polls/${result.id}`;
    }
    return result;
  }

  async getPoll(pollId: string): Promise<Poll> {
    return this.request<Poll>("GET", `/api/open/polls/${pollId}`);
  }

  async getOptions(pollId: string): Promise<PollOption[]> {
    const data = await this.request<{ options: PollOption[] }>("GET", `/api/open/polls/${pollId}/options`);
    return data.options;
  }

  async getResults(pollId: string): Promise<Vote[]> {
    const data = await this.request<{ votes: Vote[] }>("GET", `/api/open/polls/${pollId}/results`);
    return data.votes;
  }

  async vote(pollId: string, input: VoteInput): Promise<void> {
    await this.request("POST", `/api/open/polls/${pollId}/vote`, input);
  }

  async getAdminToken(pollId: string, passphrase: string): Promise<string> {
    const data = await this.request<{ token: string }>("POST", `/api/open/polls/${pollId}/admin-token`, { passphrase });
    return data.token;
  }

  async finalize(pollId: string, optionId: string, adminToken: string): Promise<FinalizeResult> {
    return this.request<FinalizeResult>("POST", `/api/open/polls/${pollId}/finalize`, { optionId, adminToken });
  }
}
