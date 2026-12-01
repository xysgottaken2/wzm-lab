function createTextureQualitySetter(base, preferenceFile) {
  const site = base.add(0x19e66fc);
  const normalize = 0x1a940133; // csel w19, w9, w20, eq
  const keepRequested = 0x2a1403f3; // mov w19, w20
  const setInt = new NativeFunction(base.add(0x143e700), 'void', ['pointer', 'int', 'int']);
  const rename = new NativeFunction(Process.getModuleByName('libc.so').getExportByName('rename'),
    'int', ['pointer', 'pointer']);
  // Retain the original three persisted preset IDs. The two intermediate
  // mip levels use new IDs so existing installations keep their quality.
  const tiers = [0, 1, 4, 2, 3];
  const overrides = new Map();
  let restore;
  let stockHttp;
  let hook;
  let currentInstruction = normalize;
  try {
    const saved = File.readAllText(preferenceFile).trim();
    if (/^[0-4]$/.test(saved)) restore = Number(saved);
  } catch (_) {}

  return choice => {
    const restoring = choice === undefined;
    if (restoring) choice = restore;
    if (choice === undefined) return;
    if (!Number.isInteger(choice) || choice < 0 || choice >= tiers.length) {
      throw new Error('Invalid texture quality preset');
    }
    const bias = tiers[choice];
    const picmip = base.add(0xab5abe8).readPointer();
    const http = base.add(0xc038170).readPointer(); // stream_http
    const prefetch = base.add(0xc0bd628).readPointer(); // stream_http_prefetch_enabled
    if (picmip.isNull() || http.isNull() || prefetch.isNull()) {
      if (restoring) return;
      throw new Error('Texture settings are unavailable');
    }
    const nextInstruction = bias === 0 ? normalize : keepRequested;
    if (currentInstruction !== nextInstruction) {
      if (site.readU32() !== currentInstruction) throw new Error('Texture normalization instruction mismatch');
      // Keep the normal texture refresh, while applying the user-selected mip level once.
      Memory.patchCode(site, 4, code => {
        const writer = new Arm64Writer(code, {pc:site});
        writer.putInstruction(nextInstruction);
        writer.flush();
      });
      currentInstruction = nextInstruction;
    }
    if (!hook) {
      hook = Interceptor.attach(base.add(0x143b1a8), {
        onEnter(args) {
          const value = overrides.get(args[0].toString());
          if (value !== undefined) args[1] = ptr(value);
        }
      });
    }
    overrides.clear();
    overrides.set(picmip.toString(), bias);
    if (choice === 2) {
      if (!stockHttp) stockHttp = [http.add(0x28).readU8(), prefetch.add(0x28).readU8()];
      overrides.set(http.toString(), 0);
      overrides.set(prefetch.toString(), 0);
      setInt(prefetch, 0, 0);
      setInt(http, 0, 0);
    } else if (stockHttp) {
      setInt(http, stockHttp[0], 0);
      setInt(prefetch, stockHttp[1], 0);
      stockHttp = undefined;
    }
    setInt(picmip, bias, 0);
    restore = undefined;
    log('texture-quality-applied', {
      choice, picmip:picmip.add(0x28).readS32(),
      http:http.add(0x28).readU8(), prefetch:prefetch.add(0x28).readU8()
    });
    if (!restoring) {
      const temp = preferenceFile + '.tmp';
      File.writeAllText(temp, String(choice));
      if (rename(Memory.allocUtf8String(temp), Memory.allocUtf8String(preferenceFile)) !== 0) {
        throw new Error('Could not save texture quality preset');
      }
    }
  };
}
