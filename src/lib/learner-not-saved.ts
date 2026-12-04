/**
 * /results banner when a diagnostic was graded but not written to the
 * learner (missing/invalid learnerToken). Vietnamese first (learner-facing
 * phrases in this app are Vietnamese), then English.
 */
export const LEARNER_NOT_SAVED_TEXT =
  "Kết quả này chưa lưu vào tiến trình của bạn vì chưa xác minh được đăng nhập. This result was not added to your learner progress because your sign-in could not be verified. Sign in again with your learner code and PIN before the next test.";

/**
 * /results banner when the database was unavailable while grading: the score
 * is computed in the browser and nothing was saved (no session, no learner
 * progress, no teacher link).
 */
export const RESULT_NOT_SAVED_DB_TEXT =
  "Kết quả này chưa lưu được vì hệ thống đang tạm thời bận (không kết nối được cơ sở dữ liệu). Điểm bên dưới vẫn đúng với bài em vừa làm; hãy làm lại bài kiểm tra sau để lưu tiến trình. This result was not saved because the database is temporarily unavailable. Your score is shown below; take the test again later to save your progress.";

/** Shown on /test when grading fails and no offline result can be built. */
export const TEST_DB_DOWN_TEXT =
  "Hệ thống đang tạm thời bận, chưa chấm và lưu được bài. Vui lòng thử lại sau ít phút.";
