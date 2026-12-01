function installVerdanskBotMovement(base, squads, maxClients) {
  const libc = Process.getModuleByName('libc.so');
  const math = Process.getModuleByName('libm.so');
  const routes = Memory.alloc(maxClients * 64);
  const commands = Memory.alloc(maxClients * 0x258);
  const lastPlan = Memory.alloc(4);
  lastPlan.writeS32(-1);

  const module = new CModule(`
    #include <gum/guminterceptor.h>

    typedef struct {
      float goal[2];
      float last_point[2];
      int idle_since, next_plan, progress_at, deadline;
      unsigned char heading, active, attempted;
    } Route;

    extern const unsigned int squads[];
    extern const void *navigation_owner;
    extern const int clock_ms;
    extern Route routes[];
    extern int last_plan;
    extern unsigned char commands[];
    extern const void *get_space(int);
    extern void get_up(const void *, float *);
    extern int project(const float *, const float *, int, const void *, const void *, float *, void *);
    extern float sinf(float);
    extern float cosf(float);
    extern float sqrtf(float);
    extern void *copy_bytes(void *, const void *, unsigned long);

    static float distance_sq(float x, float y) {
      return x*x+y*y;
    }

    static int follow_surface(float x, float y, float *height, const float up[3], const void *space,
                              float horizontal_limit, float drop_limit, float rise_limit) {
      const float point[3] = {x,y,*height};
      float near[3];
      if (project(point, up, 0, space, 0, near, 0) != 1) return 0;
      const float dz = near[2]-*height;
      if (!(distance_sq(near[0]-x, near[1]-y) <= horizontal_limit*horizontal_limit &&
            dz >= -drop_limit && dz <= rise_limit)) return 0;
      *height = near[2];
      return 1;
    }

    static int choose_route(Route *route, const float pos[3], unsigned int heading) {
      static const float dirs[8][2] = {
        {1,0},{0.7071f,0.7071f},{0,1},{-0.7071f,0.7071f},
        {-1,0},{-0.7071f,-0.7071f},{0,-1},{0.7071f,-0.7071f}
      };
      if (!navigation_owner) return 0;
      const void *space = get_space(2047);
      if (!space) return 0;
      float up[3];
      get_up(space, up);
      float start_height = pos[2]+5;
      // A low roof can have walkable ground directly beneath it. Guide the
      // bot toward that surface with normal movement and collision.
      if (!follow_surface(pos[0],pos[1],&start_height,up,space,32,192,72)) return 0;
      unsigned int short_index = 8;
      for (unsigned int step = 0; step < 8; ++step) {
        const unsigned int index = (heading+step)%8;
        const float dx = dirs[index][0], dy = dirs[index][1];
        const float x = pos[0]+dx*172, y = pos[1]+dy*172;
        // Compare each segment with the previous point so slopes are valid
        // while a sudden drop or a different floor still rejects the route.
        float height = start_height;
        if (!follow_surface(pos[0]+dx*52,pos[1]+dy*52,&height,up,space,18,30,30) ||
            !follow_surface(pos[0]+dx*110,pos[1]+dy*110,&height,up,space,18,30,30)) continue;
        if (!follow_surface(x,y,&height,up,space,18,30,30)) {
          if (short_index == 8) short_index = index;
          continue;
        }
        route->goal[0]=x; route->goal[1]=y;
        route->heading=index;
        return 1;
      }
      if (short_index == 8) return 0;
      route->goal[0]=pos[0]+dirs[short_index][0]*110;
      route->goal[1]=pos[1]+dirs[short_index][1]*110;
      route->heading=short_index;
      return 1;
    }

    void on_command(GumInvocationContext *ic) {
      if (!squads[0] || !squads[2] || clock_ms < 85000) return;
      const unsigned char *ent = gum_invocation_context_get_nth_argument(ic,0);
      const unsigned int id = *(const unsigned short *)ent;
      if (!id || id >= ${maxClients} || id >= squads[3]) return;
      const unsigned char *ps = *(const unsigned char *const *)(ent+0x168);
      Route *route = &routes[id];
      if (!ps || *(const int *)(ent+0x1d0) <= 0 || *(const int *)(ps+0x10) != 0 ||
          *(const unsigned short *)(ps+0x3aa) >= 2047 || ps[0x8824]) {
        route->idle_since=0; route->active=0;
        return;
      }
      const signed char *cmd = gum_invocation_context_get_nth_argument(ic,1);
      const int now = clock_ms;
      if (cmd[0xf4] || cmd[0xf5] || *(const unsigned int *)cmd) {
        route->idle_since=0; route->active=0;
        return;
      }
      if (!route->idle_since) route->idle_since=now;
      if (now-route->idle_since < 1000) return;

      const float *pos = (const float *)(ps+0x40);
      if (!(pos[0]>-150000 && pos[0]<150000 && pos[1]>-150000 && pos[1]<150000 &&
            pos[2]>-3000 && pos[2]<12000)) return;
      if (route->active && now >= route->progress_at) {
        const float progress = distance_sq(pos[0]-route->last_point[0],pos[1]-route->last_point[1]);
        if (progress < 12*12) {
          route->active=0;
          route->heading=(route->heading+3)%8;
        }
        route->last_point[0]=pos[0]; route->last_point[1]=pos[1];
        route->progress_at=now+1000;
      }
      if (route->active &&
          (now>=route->deadline || distance_sq(route->goal[0]-pos[0],route->goal[1]-pos[1])<20*20))
        route->active=0;
      if (!route->active) {
        if (now < route->next_plan || now == last_plan) return;
        last_plan=now;
        const unsigned int heading=route->attempted ? route->heading : id%8;
        route->attempted=1;
        if (!choose_route(route,pos,heading)) {
          route->heading=(heading+3)%8;
          route->next_plan=now+1800;
          return;
        }
        route->deadline=now+4250;
        route->progress_at=now+1250;
        route->last_point[0]=pos[0]; route->last_point[1]=pos[1];
        route->active=1;
      }

      const float dx=route->goal[0]-pos[0], dy=route->goal[1]-pos[1];
      const float d=distance_sq(dx,dy);
      const float angle=*(const float *)(ps+0x2d0)*0.01745329252f;
      if (!(d>=1 && d<=400*400 && angle>-7 && angle<7)) return;
      const float s=sinf(angle), c=cosf(angle), scale=47/sqrtf(d);
      signed char *copy=(signed char *)(commands+id*0x258);
      copy_bytes(copy,cmd,0x258);
      copy[0xf4]=(signed char)(scale*(c*dx+s*dy));
      copy[0xf5]=(signed char)(scale*(s*dx-c*dy));
      gum_invocation_context_replace_nth_argument(ic,1,copy);
    }
  `, {
    squads, navigation_owner:base.add(0x566b040).readPointer(),
    clock_ms:base.add(0x5657e08).readPointer().add(0x74),
    routes, commands, last_plan:lastPlan, get_space:base.add(0x3fee260),
    get_up:base.add(0x3fef3ac), project:base.add(0x4032504),
    sinf:math.getExportByName('sinf'), cosf:math.getExportByName('cosf'),
    sqrtf:math.getExportByName('sqrtf'), copy_bytes:libc.getExportByName('memcpy')
  });
  const hook = Interceptor.attach(base.add(0x4070b64), {onEnter:module.on_command});
  return {detach() {hook.detach();}, native:{module,routes,commands,lastPlan}};
}
