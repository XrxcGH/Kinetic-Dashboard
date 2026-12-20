// The legend of the 3D view (G47 polish, USER DECIDED 2026-12-15; QB F12) is the robot pose legend every field card
// shares (f-pose, five features decision 1): `field/poseLegend.tsx`, with the words and looks of `field/poseStyle.ts`.
// Shown only while a ghost is drawn, it says which robot is which in words (Actual and Estimate, or Main and Ghost with
// the names of a pose the user picked), so the dimmed copy is never told apart by its look alone.
// PoseSourceControl.tsx places it in the row above the view.
export { default } from '../../field/poseLegend';
export { POSE_LEGEND_TEXT } from '../../field/poseStyle';
