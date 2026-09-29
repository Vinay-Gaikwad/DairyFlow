# Printing architecture

Collections and settlements are converted into typed document models; screen components are not reused as print templates. Templates escape all inserted text. Desktop currently provides an HTML preview, Electron's native print pipeline, and save-as-PDF for receipts and A5 settlements. Android collection records are stored offline, but Android print/PDF sharing and Bluetooth ESC/POS are not implemented yet. Bluetooth printing remains a separate optional adapter and is not coupled to collection calculations.

The daily receipt starts at 2 × 2 inches. Its 2-inch width is fixed and the receipt adapter can choose a longer height when the full measurement and financial breakdown will not remain legible in 2 inches of height. The A5 settlement template is portrait, 148 × 210 mm. Android actions should only be exposed after the corresponding native print or PDF adapter is implemented and reports the capability.
