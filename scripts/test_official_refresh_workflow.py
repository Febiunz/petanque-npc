from pathlib import Path
import unittest


WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/official-npc-refresh.lock.yml"


class DetectionWorkflowTests(unittest.TestCase):
    def test_detection_uses_isolated_activation_and_requires_preparation(self):
        workflow = WORKFLOW.read_text()
        detection = workflow.split("\n  detection:\n", 1)[1].split("\n  safe_outputs:\n", 1)[0]
        activation = detection.split("      - name: Download activation artifact\n", 1)[1].split(
            "      - name: Download agent output artifact\n", 1
        )[0]
        prepare = detection.split("      - name: Prepare threat detection files\n", 1)[1].split(
            "      - name: Install AWF binary\n", 1
        )[0]
        execute = detection.split("      - name: Execute threat detection with AWF\n", 1)[1].split(
            "      - name:", 1
        )[0]

        self.assertIn("id: download-detection-activation", activation)
        self.assertIn("path: ${{ runner.temp }}/gh-aw-detection-activation", activation)
        self.assertIn("ACTIVATION_DOWNLOAD_OUTCOME: ${{ steps.download-detection-activation.outcome }}", prepare)
        self.assertIn('prepare_detection_inputs.sh" "${RUNNER_TEMP}/gh-aw-detection-activation" "/tmp/gh-aw"', prepare)
        self.assertIn("steps.detection_prepare.outcome == 'success'", execute)
        self.assertIn("steps.detection_awf_install.outcome == 'success'", execute)


if __name__ == "__main__":
    unittest.main()
