/**
 * Declarative description of the Minecraft servers.
 *
 * This file is the source of truth for *structure*. It is not the source of
 * truth for secrets or for anything naming a person: this repository is public,
 * so those live in `.env`, and a spec says which key to read, never its value.
 *
 * `provision.ts` reconciles Dokploy against this file and never the other way
 * around, so anything changed by hand in the dashboard is put back on the next
 * run.
 */

export type ServerSpec = {
  /** Compose service name inside the Dokploy project. Also the world's identity. */
  name: string;
  description: string;
  /** Compose file, relative to the repository root. */
  composeFile: string;
  /**
   * Variables the stack expects, mapped to the `.env` key they are read from.
   * All are required: the run stops listing what is missing rather than
   * deploying a server that is half configured.
   */
  env: Record<string, string>;
  /**
   * Who may connect at all, filled from two `.env` keys and written into one
   * variable. Operators are always included, so `from` only ever holds the
   * visitors who may look around without building.
   *
   * Not optional in practice: without a whitelist the server is open to anyone
   * who finds the address, and since the game mode is creative, anyone who
   * walks in can flatten the build. That is exactly how the Space Engineers
   * server was found by a stranger.
   */
  whitelist?: { fills: string; opsFrom: string; guestsFrom: string };
};

export const PROJECT = {
  name: "minecraft",
  description: "Minecraft servers, one compose stack per server.",
};

export const SERVERS: ServerSpec[] = [
  {
    name: "build",
    description:
      "Creative build server (Fabric 1.21.1 + Axiom), where the map of another server is built. Publishes 25565/tcp.",
    composeFile: "servers/build/docker-compose.yml",
    env: {
      // This image enables RCON by default *with the password "minecraft"*, and
      // BlueMap puts the container on dokploy-network, so port 25575 is
      // reachable by every other project on the overlay. Not optional.
      RCON_PASSWORD: "BUILD_RCON_PASSWORD",
      // Axiom falls back to the op check when no permissions mod is installed,
      // so this list is what grants access to the only mod that matters here.
      // A server with nobody on it is a server nobody can build on, hence
      // required rather than merely warned about.
      MINECRAFT_OPS: "BUILD_OPS",
    },
    whitelist: { fills: "MINECRAFT_WHITELIST", opsFrom: "BUILD_OPS", guestsFrom: "BUILD_GUESTS" },
  },
];
