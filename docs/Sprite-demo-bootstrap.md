# Bring up a Seeps demo Sprite

Run the bootstrap from a clone with Bash, `sprite`, and `jq`. It installs pinned, checksum-verified Swamp and Beads **inside** the Sprite and initializes a separate Beads workspace there. It does not install or change tools on your workstation.

## Rebuild or rerun

1. Check the target org's [Fly billing dashboard](https://fly.io/dashboard) for plan and remaining allowance before creating a Sprite. `sprite org list` shows the Sprites org slug, which may differ from the Fly CLI slug. If needed, run `sprite login` on the host.
2. For the existing Hacksgiving Sprite, run:

   ```bash
   bash scripts/bootstrap-sprite.sh matt-wilkie seeps-boggin-hacksgiving
   ```

   To start from scratch, explicitly allow creation with a new `seeps-` name:

   ```bash
   bash scripts/bootstrap-sprite.sh --create YOUR_SPRITES_ORG seeps-demo-2
   ```

   The script creates only on HTTP 404 and refuses an existing target unless it has the `hacksgiving-seeps` label and an admin-only URL. It uses the active CLI session; it neither exports the org token nor changes billing or URL access. Rerunning reuses the verified binaries, Git repository, and Beads database under `~/seeps-demo`. No service or public URL is started.
3. For an interactive shell, run `sprite -o YOUR_SPRITES_ORG -s YOUR_SPRITE console`, then:

   ```bash
   cd ~/seeps-demo
   export PATH="$PWD/bin:$PATH"
   swamp --version
   bd list
   ```

   Sign in to Swamp **on the Sprite** before running Swamp behaviors. Use the approved Swamp account or CI credentials; the bootstrap never copies local credentials. The bootstrap is not an agent deploy: it does not copy the project, run a workflow, or publish anything.

## Authorize the GitHub read separately

A host `flyctl` or `gh` login is not a Connector. For this demo, use a short-lived fine-grained GitHub token restricted to `maphew/hacksgiving`, with **Issues: Read-only**, **Contents: Read-only**, and the required **Metadata: Read-only**. Create a **Custom API** connection named `seeps-github`, set its base URL to `https://api.github.com`, and use the `Authorization: Bearer` header option. Use either the Sprites dashboard connector form or the private CLI input described below; never put the provider token in the Sprite or a shell command. Keep the connection default-deny until its policy is set.

The dashboard is optional: the authenticated `sprite -o matt-wilkie api` command also supports Connector management. Discover the current schema at `/openapi.json`, list existing connections at `/oauth/connections`, and create the scoped connection with `POST /oauth/connections/custom_api`. Supply the GitHub token through a private credential input and build the request in memory or a protected temporary file; never include the token in command arguments or output. Include the access policy in the creation request. Fly dashboard sign-in is not required for this CLI path; provider authorization is still required.

Scope the policy to both the exact demo name as its prefix and the `hacksgiving-seeps` label; leave allow-all off and check that only the intended Sprite matches. Fly's [Connectors guide](https://docs.fly.io/sprites/concepts/connectors.md#endpoint-allow--and-block-lists) documents the API-only endpoint allowlist. Matt selected `maphew/hacksgiving` on 2026-11-26, replacing the earlier Pelican example. The initial read paths are:

- `/repos/maphew/hacksgiving`
- `/repos/maphew/hacksgiving/issues`
- `/repos/maphew/hacksgiving/contents/README.md`

From the Sprite, use the exact gateway base URL returned by gateway discovery or shown on the connector detail page (no auth header). Verify that `GET` on the repository metadata, issue list, and README succeeds, and that `GET /rate_limit` and the former Pelican repository through the same gateway are denied. An empty issue list is valid: project work is tracked in Beads. Record statuses and non-sensitive identifiers, not credentials or response headers. No successful Connector call is established by the bootstrap alone.

### Verified Connector proof, 2026-11-26

Connector `seeps-github` (`sX2kvn1sfZ26S_J_xqzxng`) was created through the authenticated CLI and its policy read back. `allow_all` is false; access requires both name prefix `seeps-boggin-hacksgiving` and label `hacksgiving-seeps`. Only the intended Sprite matched the current organization inventory.

Automated evidence: Python `urllib.request` calls executed inside `seeps-boggin-hacksgiving` (`sprite-6a17374b-aab9-495e-9324-1c09012870a0`), without a provider auth header, returned:

| GET path | HTTP status | Verified response |
| --- | --- | --- |
| `/repos/maphew/hacksgiving` | 200 | `full_name: maphew/hacksgiving`, `private: true` |
| `/repos/maphew/hacksgiving/issues` | 200 | Empty issue list |
| `/repos/maphew/hacksgiving/contents/README.md` | 200 | `path: README.md` |
| `/rate_limit` | 403 | Denied |
| `/repos/maphew/pelican-themes-preview/issues` | 403 | Denied |

Gateway discovery returned `https://api.sprites.dev/v1/gateway/custom_api/sX2kvn1sfZ26S_J_xqzxng`; the check ended with `CONNECTOR_CHECK=PASS` and exit code 0. The GitHub credential was submitted to the control plane through stdin from private local input; it was not sent to the Sprite. This establishes the Connector read path, not an agent deployment or end-to-end Swamp run.
