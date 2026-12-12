#!/usr/bin/env bash
set -euo pipefail

# The APKs are built once on the first VM. The second VM verifies an identical
# pair against the original SHA-256 manifest before running the reverse order.
output="${RUNNER_TEMP:?}/question-scroll"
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
class='app.hapi.companion.feature.chat.QuestionDetailsTest'
method='detailsFollowLiveAnswersWithoutActionsAndKeepSourceAndErrorsAccessible'
"$adb" shell pm list instrumentation | tr -d '\r' | tee "$output/runner.txt"
grep -Fq "instrumentation:$runner (target=run.hapi.companion)" "$output/runner.txt"

order=(control scroll)
if [[ $1 == reverse ]]; then order=(scroll control); fi
failed=0
for pair in {01..12}; do
    for variant in "${order[@]}"; do
        stem="$output/$pair-$variant"
        "$adb" logcat -c
        status=0
        started=$(date +%s%3N)
        timeout 45s "$adb" shell am instrument -w -r \
            -e class "$class#$method" -e hapiVariant "$variant" "$runner" \
            > "$stem.status" 2>&1 || status=$?
        elapsed=$(( $(date +%s%3N) - started ))
        "$adb" logcat -d -v threadtime > "$stem.logcat"
        tr -d '\r' < "$stem.status" > "$stem.txt"
        verdict=pass
        if (( status != 0 )) ||
            ! grep -Fxq "INSTRUMENTATION_STATUS: class=$class" "$stem.txt" ||
            ! grep -Fxq "INSTRUMENTATION_STATUS: test=$method" "$stem.txt" ||
            ! grep -Fxq 'INSTRUMENTATION_STATUS: numtests=1' "$stem.txt" ||
            ! grep -Fxq 'INSTRUMENTATION_CODE: -1' "$stem.txt" ||
            [[ $(grep -cFx 'INSTRUMENTATION_STATUS_CODE: 1' "$stem.txt") != 1 ]] ||
            [[ $(grep -cFx 'INSTRUMENTATION_STATUS_CODE: 0' "$stem.txt") != 1 ]] ||
            grep -Eq '^INSTRUMENTATION_(FAILED|STATUS_CODE: -)' "$stem.txt" ||
            ! grep -Eq "HapiRule *: variant=$variant$" "$stem.logcat" ||
            [[ $(grep -Ec 'HapiBoundary *: closed cycle=' "$stem.logcat") != 8 ]]; then
            verdict=fail
            failed=$((failed + 1))
            tail -60 "$stem.txt"
        fi
        printf '%s\t%s\t%s\t%s\t%s\n' "$pair" "$variant" "$verdict" "$elapsed" "$status" | tee -a "$output/results.tsv"
        grep -E 'Hapi(Rule|Source) *:' "$stem.logcat" | tail -8 || true
    done
done
[[ $(wc -l < "$output/results.tsv") == 24 ]]
(( failed == 0 ))
