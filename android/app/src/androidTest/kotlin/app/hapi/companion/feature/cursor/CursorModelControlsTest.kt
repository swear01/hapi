package app.hapi.companion.feature.cursor

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import app.hapi.companion.feature.chat.SessionConfigSheet
import app.hapi.companion.feature.chat.SessionConfigSheetContent
import app.hapi.companion.feature.chat.SessionConfigUi
import app.hapi.companion.ui.theme.HapiTheme
import app.hapi.protocol.catalog.PermissionMode
import app.hapi.protocol.wire.CursorModelSummary
import app.hapi.protocol.wire.CursorModelsResponse
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class CursorModelControlsTest {
    @get:Rule val compose = createComposeRule()

    @Test fun loadingAndLoadedCatalogDoNotReopenTheNetworkRequest() {
        val wire = "grok[fast=false]"
        val eligible = SessionConfigUi(
            flavor = "cursor", active = true, controlledByUser = false,
            permissionMode = "default", permissionModes = emptyList(),
            model = wire, modelOptions = emptyList(), modelOptionsLoading = false,
            effort = null, effortOptions = null,
        )
        val config = mutableStateOf(eligible)
        val visible = mutableStateOf(true)
        var loads = 0
        compose.setContent {
            if (visible.value) HapiTheme {
                SessionConfigSheet(config.value, contextUsage = null, onDismiss = {},
                    onSetPermissionMode = {}, onSetModel = {}, onSetEffort = {}, onLoadModelOptions = { loads++ })
            }
        }
        compose.runOnIdle { assertEquals(1, loads); config.value = eligible.copy(modelOptionsLoading = true) }
        compose.runOnIdle {
            config.value = eligible.copy(
                modelOptions = null, cursorCatalog = CursorModelsResponse(true, listOf(CursorModelSummary(wire))),
            )
        }
        compose.runOnIdle { assertEquals(1, loads); config.value = config.value.copy(model = "grok-fast") }
        compose.runOnIdle { assertEquals(2, loads); visible.value = false }
        compose.runOnIdle { visible.value = true }
        compose.runOnIdle { assertEquals(3, loads) }
    }

    @Test fun changingSpeedPreservesReasoningAndSendsOneAdvertisedId() {
        val id = "grok-4.7[reasoning_effort=high,fast=false]"
        val fast = id.replace("false", "true")
        val alias = "cursor-grok-4.7-high"
        val response = CursorModelsResponse(
            true,
            listOf(id, fast, id.replace("high", "low"), fast.replace("high", "low")).map { CursorModelSummary(it) },
            cliModelSkus = listOf(CursorModelSummary(alias)),
        )
        verifySpeedChange(response, alias, fast)
    }

    @Test fun cursorPermissionRowsDisableWhileSettingsArePending() {
        val config = mutableStateOf(SessionConfigUi(
            flavor = "cursor", active = true, controlledByUser = false, permissionMode = "default",
            permissionModes = listOf(PermissionMode.Plan), model = null, modelOptions = null,
            modelOptionsLoading = false, effort = null, effortOptions = null, pending = true,
        ))
        val changes = mutableListOf<PermissionMode>()
        compose.setContent {
            HapiTheme {
                SessionConfigSheetContent(config.value, { changes.add(it) }, {}, {})
            }
        }
        compose.onNodeWithText(PermissionMode.Plan.label).assertIsNotEnabled()
        compose.runOnIdle { config.value = config.value.copy(pending = false) }
        compose.onNodeWithText(PermissionMode.Plan.label).assertIsEnabled().performClick()
        compose.runOnIdle { assertEquals(listOf(PermissionMode.Plan), changes) }
    }

    @Test fun accountDefaultAllowsAnExplicitAutoSelection() {
        val config = SessionConfigUi(
            flavor = "cursor", active = true, controlledByUser = false,
            permissionMode = "default", permissionModes = emptyList(),
            model = null, modelOptions = null, modelOptionsLoading = false,
            effort = null, effortOptions = null,
            cursorCatalog = CursorModelsResponse(true, currentModelId = "default[]"),
        )
        val changes = mutableListOf<String?>()
        compose.setContent {
            HapiTheme {
                SessionConfigSheet(config, contextUsage = null, onDismiss = {},
                    onSetPermissionMode = {}, onSetModel = { changes.add(it) }, onSetEffort = {}, onLoadModelOptions = {})
            }
        }
        compose.onNodeWithText("Default", useUnmergedTree = true).performClick()
        compose.onNodeWithText("Auto", useUnmergedTree = true).performClick()
        compose.runOnIdle { assertEquals(listOf("auto"), changes) }
    }

    @Test fun liveFamilyChangeWaitsForExplicitVariantBeforeSending() {
        val from = "grok[fast=false]"
        val first = "gpt[context=272k,fast=false]"
        val target = "gpt[context=1m,fast=true]"
        val catalog = CursorModelsResponse(true, listOf(from, first, target).map { CursorModelSummary(it) })
        val changes = mutableListOf<String>()
        compose.setContent {
            HapiTheme {
                CursorModelControls(catalog, from, enabled = true, live = true, onSelect = { changes.add(it) })
            }
        }

        compose.onNodeWithText("grok", useUnmergedTree = true).performClick()
        compose.onNodeWithText("gpt", useUnmergedTree = true).performClick()
        compose.runOnIdle { assertEquals(emptyList<String>(), changes) }

        compose.onNodeWithText("Variant").performClick()
        compose.onNodeWithText(target, useUnmergedTree = true).performClick()
        compose.runOnIdle { assertEquals(listOf(target), changes) }
    }

    @Test fun parameterizedBareFamilySendsTheAdvertisedFastSku() {
        val high = "cursor-grok-4.5-high"
        val fast = "$high-fast"
        val response = CursorModelsResponse(
            true,
            listOf(CursorModelSummary("grok-4.5")),
            cliModelSkus = listOf(CursorModelSummary(high), CursorModelSummary(fast)),
            parameterized = true,
        )
        verifySpeedChange(response, high, fast)
    }

    private fun verifySpeedChange(response: CursorModelsResponse, initial: String, fast: String) {
        val selected = mutableStateOf(initial)
        val changes = mutableListOf<String>()
        compose.setContent {
            HapiTheme {
                Column {
                    CursorModelControls(response, selected.value, enabled = true) {
                        selected.value = it
                        changes.add(it)
                    }
                }
            }
        }
        compose.onNodeWithText("Standard").performClick()
        compose.onNodeWithText("Fast", useUnmergedTree = true).performClick()
        compose.onNodeWithText("high").assertIsDisplayed()
        compose.runOnIdle { assertEquals(listOf(fast), changes) }
    }
}
