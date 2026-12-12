// Read host VM counters and physical footprint of the test stack only.
// Compile using the macOS SDK. One short sample per second until the test exits.
#include <libproc.h>
#include <mach/mach.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/sysctl.h>
#include <sys/time.h>
#include <unistd.h>

static volatile sig_atomic_t stopping;
static void stop_sampling(int sig) { (void)sig; stopping = 1; }

static int metric(const char *name) {
    if (!strncmp(name, "SimRenderServer", 15)) return 0;
    if (!strncmp(name, "SimMetalHost", 12)) return 1;
    if (!strcmp(name, "Hapi")) return 2;
    if (!strcmp(name, "SpringBoard")) return 3;
    if (!strcmp(name, "xcodebuild")) return 4;
    return -1;
}

static void sample(mach_port_t host) {
    struct timeval tv;
    gettimeofday(&tv, NULL);
    vm_statistics64_data_t vm = {0};
    mach_msg_type_number_t n = HOST_VM_INFO64_COUNT;
    int vm_ok = host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&vm, &n) == KERN_SUCCESS;
    struct xsw_usage swap = {0};
    size_t len = sizeof(swap);
    int swapped = sysctlbyname("vm.swapusage", &swap, &len, NULL, 0);
    int pressure = -1;
    len = sizeof(pressure);
    if (sysctlbyname("kern.memorystatus_vm_pressure_level", &pressure, &len, NULL, 0) != 0) pressure = -1;
    pid_t pids[4096];
    int count = proc_listpids(PROC_ALL_PIDS, 0, pids, sizeof(pids));
    uint64_t sizes[5] = {0};
    int renderer_count = 0;
    for (int i = 0; count > 0 && i < count/(int)sizeof(pid_t) && i < 4096; i++) {
        char name[256] = {0};
        if (pids[i] <= 0 || proc_name(pids[i], name, sizeof(name)) <= 0) continue;
        int k = metric(name);
        if (k < 0) continue;
        struct rusage_info_v2 info = {0};
        if (proc_pid_rusage(pids[i], RUSAGE_INFO_V2, (rusage_info_t *)&info)) continue;
        if (!k) renderer_count++;
        sizes[k] += info.ri_phys_footprint;
    }
    printf("%lld.%06d,%d,%d,%d,%u,%u,%llu,%llu,%llu,%llu,%lld,%d",
           (long long)tv.tv_sec, (int)tv.tv_usec, vm_ok, pressure, getpagesize(),
           vm.free_count, vm.compressor_page_count, (unsigned long long)vm.compressions,
           (unsigned long long)vm.decompressions, (unsigned long long)vm.swapins,
           (unsigned long long)vm.swapouts, swapped ? -1LL : (long long)swap.xsu_used,
           renderer_count);
    for (int k = 0; k < 5; k++) printf(",%llu", (unsigned long long)sizes[k]);
    putchar('\n');
}

int main(void) {
    signal(SIGTERM, stop_sampling);
    signal(SIGINT, stop_sampling);
    setlinebuf(stdout);
    puts("utc,vm_ok,pressure,page_size,free_pages,compressor_pages,compressions,decompressions,swapins,swapouts,swap_bytes,renderers,render_bytes,metal_bytes,hapi_bytes,springboard_bytes,xcodebuild_bytes");
    mach_port_t host = mach_host_self();
    while (!stopping) { sample(host); if (!stopping) sleep(1); }
    return 0;
}
