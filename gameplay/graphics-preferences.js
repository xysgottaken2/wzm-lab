function createGraphicsPreferences(path) {
  const limits = {
    sun: [0, 1], spot: [0, 1], culling: [0, 1],
    lod: [0, -1000], distant: [0, 1], fsr: [0, 1, 2, 3, 4, 5, 6],
    upscaledQuality: [0, 1, 2, 3, 4, 5]
  };
  const keys = Object.keys(limits);
  let values;
  let status = '';

  function validate(profile) {
    if (!profile || profile.version !== 1 || !profile.values ||
        !keys.every(key => limits[key].includes(profile.values[key]))) {
      throw new Error('Invalid Lab graphics profile');
    }
    return Object.fromEntries(keys.map(key => [key, profile.values[key]]));
  }

  let saved;
  try { saved = File.readAllText(path); } catch (_) {}
  if (saved !== undefined) {
    try { values = validate(JSON.parse(saved)); }
    catch (error) { log('graphics-preferences-read-error', {error: String(error)}); }
  }

  return {
    lua() {
      const fields = values ? keys.map(key => key + '=' + values[key]).join(',') : '';
      return 'rawset(_G,"ProjectWZMGraphicsPreferences",{' + fields + '});' +
        'rawset(_G,"ProjectWZMGraphicsSaveStatus",' + JSON.stringify(status) + ');';
    },
    save(payload) {
      try {
        const fields = payload.split(',');
        if (fields.length !== keys.length || !fields.every(value => /^-?\d+$/.test(value))) {
          throw new Error('Malformed Lab graphics settings');
        }
        const profile = {version: 1, values: Object.fromEntries(keys.map((key, index) =>
          [key, Number(fields[index])]))};
        const next = validate(profile);
        const temp = path + '.tmp';
        const rename = new NativeFunction(Process.getModuleByName('libc.so').getExportByName('rename'),
          'int', ['pointer', 'pointer']);
        File.writeAllText(temp, JSON.stringify(profile) + '\n');
        if (rename(Memory.allocUtf8String(temp), Memory.allocUtf8String(path)) !== 0) {
          throw new Error('Could not replace graphics preferences');
        }
        values = next;
        status = 'saved';
        log('graphics-preferences-saved', values);
      } catch (error) {
        status = 'failed';
        log('graphics-preferences-save-error', {error: String(error)});
      }
      return 'local-graphics:' + status;
    }
  };
}
