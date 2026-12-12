#!/usr/bin/env bash
set -euo pipefail

# Both disposable emulator VMs use the pair built by the same upstream job.
output="${RUNNER_TEMP:?}/question-shard"
mkdir -p "$output"
cd "$RUNNER_TEMP/question-apks"
sha256sum --check SHA256SUMS
cp SHA256SUMS "$output/"
cd "$GITHUB_WORKSPACE/android"

# Reuse the benchmark's SDK, KVM emulator, boot checks, animations and cleanup.
# The shared pair replaces the normal build running in parallel with SDK setup.
sed -e '/^log_time apk_build_start$/,/^prebuild_pid=\$!$/d' \
    -e '/^# Finish Kotlin/,/^(( prebuild_status == 0 ))/d' \
    -e '/^\.\/gradlew --console=plain :app:connectedDebugAndroidTest/,$d' \
    ci/run-ci-emulator.sh > "$RUNNER_TEMP/start-api-36.sh"
grep -qx 'log_time emulator_boot_ready' "$RUNNER_TEMP/start-api-36.sh"
if grep -q 'gradlew' "$RUNNER_TEMP/start-api-36.sh"; then exit 2; fi
source "$RUNNER_TEMP/start-api-36.sh" 36 0

"$adb" install -r -t "$RUNNER_TEMP/question-apks/app-debug.apk"
"$adb" install -r -t "$RUNNER_TEMP/question-apks/app-debug-androidTest.apk"
runner='run.hapi.companion.test/androidx.test.runner.AndroidJUnitRunner'
"$adb" shell pm list instrumentation | tr -d '\r' | tee "$output/runner.txt"
grep -Fq "instrumentation:$runner (target=run.hapi.companion)" "$output/runner.txt"

order=(control scroll)
if [[ $1 == reverse ]]; then order=(scroll control); fi
failed=0
for pair in {01..06}; do
    for variant in "${order[@]}"; do
        stem="$output/$pair-$variant"
        # Recreate fresh install state for the two test packages on every pass.
        # Keep the emulator booted, so each invocation has all 16 predecessors.
        status=0
        for package in run.hapi.companion run.hapi.companion.test; do
            if ! timeout 10s "$adb" shell pm clear "$package" | tr -d '\r' | grep -Fxq Success; then
                echo "::error::Could not reset $package before $pair-$variant"
                status=98
            fi
        done
        "$adb" logcat -c
        "$adb" logcat -v threadtime HapiTrace:V HapiMerged:V HapiRaw:V TestRunner:I \
            AndroidJUnitRunner:I AndroidRuntime:E '*:W' > "$stem.logcat" 2>&1 &
        logger=$!
        started=$(date +%s%3N)
        if (( status == 0 )); then
            timeout -k 5s 100s "$adb" shell am instrument -w -r \
                -e numShards 2 -e shardIndex 0 -e hapiVariant "$variant" "$runner" \
                > "$stem.status" 2>&1 || status=$?
        else
            echo 'Preparation failed' > "$stem.status"
        fi
        elapsed=$(( $(date +%s%3N) - started ))
        kill "$logger" 2>/dev/null || true
        wait "$logger" 2>/dev/null || true
        verdict=pass
        if ! python3 "$GITHUB_WORKSPACE/.github/diagnostics/question-shard-record.py" \
                "$stem" "$variant" "$status" "$elapsed"; then
            verdict=fail
            failed=$((failed + 1))
            grep -E 'INSTRUMENTATION_(FAILED|STATUS_CODE: -)|Exception|AssertionError' "$stem.status" | tail -10 || true
        fi
        printf '%s\t%s\t%s\t%s\t%s\n' "$pair" "$variant" "$verdict" "$elapsed" "$status" | tee -a "$output/results.tsv"
    done
done
[[ $(wc -l < "$output/results.tsv") == 12 ]]
(( failed == 0 ))
