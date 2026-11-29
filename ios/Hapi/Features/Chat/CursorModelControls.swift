import HapiProtocol
import SwiftUI

struct CursorModelControls: View {
    let catalog: CursorModelCatalog
    let selection: String?
    var showsFamilyPicker = true
    let onSelect: (String) -> Void

    var body: some View {
        let wire = catalog.displayWire(for: selection)
        if showsFamilyPicker {
            familyPicker(wire)
        }

        ForEach(Array(catalog.fields(for: wire).enumerated()), id: \.offset) { _, field in
            let selected = field.choices.firstIndex { $0.wire == wire }
            Picker(LocalizedStringKey(field.title), selection: Binding(
                get: { selected },
                set: { index in
                    if let index, field.choices.indices.contains(index), let target = field.choices[index].wire, target != wire {
                        onSelect(target)
                    }
                }
            )) {
                if selected == nil {
                    Text("Select").tag(Int?.none).disabled(true)
                }
                ForEach(Array(field.choices.enumerated()), id: \.offset) { index, choice in
                    Text(LocalizedStringKey(choice.label)).tag(Optional(index)).disabled(choice.wire == nil)
                }
            }
        }
    }

    private func familyPicker(_ wire: String) -> some View {
        let family = catalog.family(for: wire)
        return Picker("Model", selection: Binding(
            get: { wire == "auto" ? "auto" : family },
            set: { next in
                guard let next, next != family else { return }
                if next == "auto" {
                    guard wire != "auto" else { return }
                    onSelect("auto")
                } else if let id = catalog.defaultWire(for: next) {
                    onSelect(id)
                }
            }
        )) {
            Text("Auto").tag(String?.some("auto"))
            if wire != "auto", family == nil {
                (wire == "default" ? Text("Default") : Text(verbatim: wire)).tag(String?.none).disabled(true)
            }
            ForEach(catalog.families, id: \.self) { key in
                Text(verbatim: catalog.label(for: key)).tag(Optional(key))
            }
        }
    }
}
