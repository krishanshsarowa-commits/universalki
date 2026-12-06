import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Analytics from "./AnalyticsService.ts";

it.effect(
  "operates without an identity store or network client even when inherited telemetry is enabled",
  () =>
    Effect.gen(function* () {
      const analytics = yield* Analytics.AnalyticsService;
      yield* analytics.record("test.event", { value: 1 });
      yield* analytics.recordOwners([], "server");
      yield* analytics.flush;
    }).pipe(
      Effect.provide(
        Layer.merge(
          Analytics.layer,
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { T3CODE_TELEMETRY_ENABLED: "true" } }),
          ),
        ),
      ),
    ),
);
