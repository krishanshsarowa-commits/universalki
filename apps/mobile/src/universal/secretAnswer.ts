import {
  ConnectionDriver,
  connectionRoutes,
  entryWithRoutes,
  EnvironmentRegistry,
  isVerifiedHttpsRoute,
} from "@t3tools/client-runtime/connection";
import { answerSecretInTailnetSession } from "@t3tools/client-runtime/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { SecretRequestError, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { connectionAtomRuntime } from "../connection/runtime";

export const answerOnTailnet = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "answer secret request over verified HTTPS",
  tag: WS_METHODS.secretsAnswerRequest,
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) =>
      JSON.stringify([environmentId, input.threadId, input.turnItemId]),
  },
  execute: (input, _registry, environmentId) =>
    Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        const driver = yield* ConnectionDriver;
        const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
        const routes = entry ? connectionRoutes(entry).filter(isVerifiedHttpsRoute) : [];
        const rejected = new SecretRequestError({ reason: "insecure_transport" });
        if (!entry?.enabled || routes.length === 0) return yield* rejected;
        const { session } = yield* driver
          .connect(entryWithRoutes(entry, routes), () => Effect.void)
          .pipe(Effect.mapError(() => rejected));
        yield* answerSecretInTailnetSession(session, input);
      }),
    ),
});
