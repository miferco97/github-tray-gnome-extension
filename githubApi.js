import Gio from "gi://Gio";

export class GitHubApi {
  constructor(hostname = "") {
    this._hostname = hostname;
  }

  // Executes a `gh api` command and returns the parsed JSON response
  async _ghApi(endpoint, method = "GET") {
    const argv = ["gh", "api"];

    if (method !== "GET") {
      argv.push("-X", method);
    }

    if (this._hostname) {
      argv.push("--hostname", this._hostname);
    }

    argv.push(endpoint);

    const proc = Gio.Subprocess.new(
      argv,
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );

    return new Promise((resolve, reject) => {
      proc.communicate_utf8_async(null, null, (subprocess, result) => {
        try {
          const [, stdout, stderr] =
            subprocess.communicate_utf8_finish(result);
          if (!subprocess.get_successful()) {
            reject(new Error(stderr?.trim() || `gh api failed: ${endpoint}`));
            return;
          }
          resolve(stdout?.trim() ? JSON.parse(stdout) : null);
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  // Executes a GraphQL query via `gh api graphql`
  async _ghGraphql(query) {
    const argv = ["gh", "api", "graphql", "-f", `query=${query}`];

    if (this._hostname) {
      argv.push("--hostname", this._hostname);
    }

    const proc = Gio.Subprocess.new(
      argv,
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );

    return new Promise((resolve, reject) => {
      proc.communicate_utf8_async(null, null, (subprocess, result) => {
        try {
          const [, stdout, stderr] =
            subprocess.communicate_utf8_finish(result);
          if (!subprocess.get_successful()) {
            reject(new Error(stderr?.trim() || "gh graphql failed"));
            return;
          }
          resolve(stdout?.trim() ? JSON.parse(stdout) : null);
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  async fetchUserInfo() {
    return this._ghApi("/user");
  }

  async fetchRepositories(settings) {
    const sortBy = settings.get_string("sort-by");
    const sortOrder = settings.get_string("sort-order");

    let apiSort = "updated";
    const apiDirection = sortOrder === "asc" ? "asc" : "desc";

    switch (sortBy) {
      case "stars":
        apiSort = "updated";
        break;
      case "name":
        apiSort = "full_name";
        break;
      case "created":
        apiSort = "created";
        break;
      case "pushed":
        apiSort = "pushed";
        break;
      case "updated":
      default:
        apiSort = "updated";
        break;
    }

    return this._ghApi(
      `/user/repos?per_page=100&sort=${apiSort}&direction=${apiDirection}&affiliation=owner,collaborator,organization_member`,
    );
  }

  async fetchFollowers() {
    return this._ghApi("/user/followers?per_page=100");
  }

  async fetchRepoIssues(owner, repo, perPage = 10) {
    return this._ghApi(
      `/repos/${owner}/${repo}/issues?state=open&sort=updated&per_page=${perPage}`,
    );
  }

  async fetchNotifications(perPage = 100) {
    return this._ghApi(`/notifications?per_page=${perPage}`);
  }

  async markNotificationRead(threadId) {
    return this._ghApi(`/notifications/threads/${threadId}`, "PATCH");
  }

  async fetchRepoWorkflowRuns(owner, repo, perPage = 10) {
    const data = await this._ghApi(
      `/repos/${owner}/${repo}/actions/runs?per_page=${perPage}`,
    );

    if (data?.workflow_runs) {
      data.workflow_runs.forEach((run) => {
        run.repository_full_name = `${owner}/${repo}`;
      });
    }

    return data?.workflow_runs || [];
  }

  async rerunWorkflow(owner, repo, runId) {
    await this._ghApi(
      `/repos/${owner}/${repo}/actions/runs/${runId}/rerun-failed-jobs`,
      "POST",
    );
    return true;
  }

  /**
   * Fetches the state (open/closed/merged) for a batch of notifications
   * that refer to Issues or Pull Requests, using a single GraphQL query.
   *
   * @param {Array} notifications - raw notification objects from REST API
   * @returns {Promise<Map<string, {state: string, isDraft: boolean}>>}
   *   Map keyed by notification.id with enriched state data
   */
  async fetchNotificationStates(notifications) {
    const resolvable = notifications.filter((n) => {
      const type = n.subject?.type;
      return (
        (type === "Issue" || type === "PullRequest") && n.subject?.url
      );
    });

    if (resolvable.length === 0) return new Map();

    const aliases = [];
    const aliasToId = new Map();

    for (const n of resolvable) {
      const match = n.subject.url.match(
        /repos\/([^/]+)\/([^/]+)\/(issues|pulls)\/(\d+)$/,
      );
      if (!match) continue;

      const [, owner, repo, , number] = match;
      const alias = `n${n.id.replace(/\D/g, "")}`;
      aliasToId.set(alias, n.id);

      if (n.subject.type === "PullRequest") {
        aliases.push(
          `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
            pullRequest(number: ${number}) { state isDraft }
          }`,
        );
      } else {
        aliases.push(
          `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
            issue(number: ${number}) { state }
          }`,
        );
      }
    }

    if (aliases.length === 0) return new Map();

    const query = `{ ${aliases.join("\n")} }`;
    const data = await this._ghGraphql(query);

    if (data?.errors) {
      console.error(
        "[GitHubApi] GraphQL errors:",
        JSON.stringify(data.errors),
      );
    }

    const result = new Map();
    for (const [alias, notifId] of aliasToId) {
      const repoData = data?.data?.[alias];
      if (!repoData) continue;

      const item = repoData.pullRequest ?? repoData.issue;
      if (!item) continue;

      result.set(notifId, {
        state: item.state ?? null,
        isDraft: item.isDraft ?? false,
      });
    }

    return result;
  }

  sortRepositories(repos, settings) {
    const sortBy = settings.get_string("sort-by");
    const sortOrder = settings.get_string("sort-order");
    const maxRepos = settings.get_int("max-repos");

    repos.sort((a, b) => {
      let valueA, valueB;

      switch (sortBy) {
        case "stars":
          valueA = a.stargazers_count;
          valueB = b.stargazers_count;
          break;
        case "name":
          valueA = a.name.toLowerCase();
          valueB = b.name.toLowerCase();
          break;
        case "created":
          valueA = new Date(a.created_at).getTime();
          valueB = new Date(b.created_at).getTime();
          break;
        case "pushed":
          valueA = new Date(a.pushed_at).getTime();
          valueB = new Date(b.pushed_at).getTime();
          break;
        case "updated":
        default:
          valueA = new Date(a.updated_at).getTime();
          valueB = new Date(b.updated_at).getTime();
          break;
      }

      if (sortOrder === "asc") {
        return valueA > valueB ? 1 : valueA < valueB ? -1 : 0;
      } else {
        return valueA < valueB ? 1 : valueA > valueB ? -1 : 0;
      }
    });

    repos.splice(maxRepos);
  }
}
