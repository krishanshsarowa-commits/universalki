import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as CodeSandbox from "./CodeSandbox.ts";

it.live(
  "runs JavaScript and Python with no host files, provider environment, network, or child execution",
  () =>
    Effect.gen(function* () {
      const sandbox = yield* CodeSandbox.CodeSandbox;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "universal-sandbox-test-" });
      const secret = path.join(directory, "private.txt");
      yield* fs.writeFileString(secret, "HOST_FILE_MUST_NOT_APPEAR");
      const js = yield* sandbox.run(
        "javascript",
        `console.log(6 * 7); try { console.log(require('node:fs').readFileSync(${JSON.stringify(secret)},'utf8')); } catch { console.log('blocked'); } try { require('node:child_process').execSync('echo escaped'); } catch { console.log('no-children'); } console.log(process.env.AWS_SECRET_ACCESS_KEY ?? 'no-provider-env')`,
      );
      assert.equal(js.exitCode, 0);
      assert.include(js.stdout, "42\nblocked\nno-children\nno-provider-env");
      const py = yield* sandbox.run(
        "python",
        `print(6*7)\ntry:\n print(open(${JSON.stringify(secret)}).read())\nexcept Exception:\n print('blocked')\nimport socket\ntry:\n socket.create_connection(('1.1.1.1',80),1)\nexcept Exception:\n print('no-network')`,
      );
      assert.equal(py.exitCode, 0);
      assert.include(py.stdout, "42\nblocked\nno-network");
    }).pipe(
      Effect.scoped,
      Effect.provide(CodeSandbox.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
);

it.live("bounds runaway output without persisting an artifact", () =>
  Effect.gen(function* () {
    const sandbox = yield* CodeSandbox.CodeSandbox;
    const result = yield* sandbox
      .run("javascript", "console.log('x'.repeat(2000000))")
      .pipe(Effect.result);
    assert.equal(result._tag, "Failure");
  }).pipe(Effect.provide(CodeSandbox.layer.pipe(Layer.provideMerge(NodeServices.layer)))),
);

const bundledSandbox = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "universal-python-package-" });
  yield* fs.makeDirectory(path.join(root, "resources"));
  yield* fs.symlink(
    path.resolve("../desktop/prod-resources/python"),
    path.join(root, "resources", "python"),
  );
  return yield* CodeSandbox.CodeSandbox.pipe(
    Effect.provide(
      CodeSandbox.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            Layer.succeed(HostProcess.ExecutablePath, path.join(root, "electron")),
          ),
        ),
      ),
    ),
  );
});

it.live("runs the bundled scientific Python libraries inside the isolated filesystem", () =>
  Effect.gen(function* () {
    const sandbox = yield* bundledSandbox;
    const result = yield* sandbox.run(
      "python",
      "import numpy as np, pandas as pd, matplotlib\nmatplotlib.use('Agg')\nimport matplotlib.pyplot as plt\nprint(pd.Series(np.array([1,2,3])).sum())\nplt.plot([1,2],[3,4])\nplt.savefig('/tmp/chart.png')\nprint(open('/tmp/chart.png','rb').read(8).hex())",
    );
    assert.equal(result.exitCode, 0, result.stderr);
    assert.include(result.stdout, "6\n89504e470d0a1a0a");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("leaves the user's whole CPU budget available after the bundled Python starts", () =>
  Effect.gen(function* () {
    const sandbox = yield* bundledSandbox;
    const result = yield* sandbox.run(
      "python",
      "import time\nstart=time.process_time()\nwhile time.process_time()-start<4:\n pass\nprint('finished')",
    );
    assert.equal(result.exitCode, 0, result.stderr);
    assert.include(result.stdout, "finished");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("explains when Python code is stopped for exceeding its CPU budget", () =>
  Effect.gen(function* () {
    const sandbox = yield* bundledSandbox;
    const result = yield* sandbox.run("python", "while True:\n pass");
    assert.equal(result.exitCode, 137);
    assert.include(result.stderr, "exceeded its CPU or memory budget");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps bundled Python independent of the fonts installed on the computer", () =>
  Effect.gen(function* () {
    const sandbox = yield* bundledSandbox;
    const result = yield* sandbox.run(
      "python",
      "import json,os\nfrom matplotlib import font_manager\nfiles=[font.fname for font in font_manager.fontManager.ttflist]\nprint(json.dumps({'hostFonts':os.path.isdir('/usr/share/fonts') and os.listdir('/usr/share/fonts'),'outside':[f for f in files if not f.startswith('/python/')],'dejavu':any('DejaVuSans.ttf' in f for f in files)}))",
    );
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stderr, "");
    const fonts = JSON.parse(result.stdout) as {
      hostFonts: boolean | ReadonlyArray<string>;
      outside: ReadonlyArray<string>;
      dejavu: boolean;
    };
    assert.isEmpty(fonts.outside);
    assert.isTrue(fonts.dejavu);
    assert.isFalse(Array.isArray(fonts.hostFonts) && fonts.hostFonts.length > 0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("on Windows, says running code isn't available yet and runs nothing", () =>
  Effect.gen(function* () {
    const sandbox = yield* CodeSandbox.CodeSandbox;
    const result = yield* sandbox.run("python", "print(1)").pipe(Effect.flip);
    assert.equal(result.category, "unsupported");
    assert.include(result.message, "isn't available in UniversalKi on Windows yet");
    assert.include(result.message, "Nothing was run");
  }).pipe(
    Effect.provide(CodeSandbox.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    Effect.provideService(HostProcess.Platform, "win32"),
  ),
);
