function installLocalThirdPerson(base) {
  const enable = new NativeFunction(base.add(0x47413d8), 'void', ['pointer', 'int']);
  const clients = base.add(0x5657e70).readPointer();
  let reported = false;
  const listener = Interceptor.attach(base.add(0x4070b64), {
    onEnter(args) {
      const player = args[0];
      if (player.readS16() !== 0 || player.add(0x1d0).readS32() <= 0) return;
      try {
        const client = clients.readPointer();
        const ps = player.add(0x168).readPointer();
        // Only the local, living player with normal movement and ground contact.
        if (client.isNull() || client.add(8).readU8() !== 7 || ps.isNull() ||
            ps.add(0x10).readS32() !== 0 || ps.add(0x3aa).readU16() >= 0x7ff ||
            ps.add(0x8824).readU8() !== 0) return;

        const cameraFlags = ps.add(0x5174);
        const flags = cameraFlags.readU32();
        const enabled = (ps.add(0x28).readU32() & 0x20000) !== 0;
        if (enabled && (flags & 6) === 4) return;

        // The stock script's "third_person" mode and its enable operation.
        cameraFlags.writeU32(((flags & ~6) | 4) >>> 0);
        if (!enabled) enable(ps, 1);
        if (!reported) {
          reported = true;
          log('local-match-camera', {mode:'third_person'});
        }
      } catch (error) {
        listener.detach();
        log('local-match-camera-error', {error:String(error)});
      }
    }
  });
  return listener;
}
