const express = require("express");
const auth = require("../middleware/auth");
const validId = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
const roster = `SELECT DISTINCT s.id AS student_id, s.first_name, s.last_name, s.profile_image_url,
  a.status, DATE_FORMAT(a.checked_in_at, '%Y-%m-%dT%H:%i:%sZ') AS checked_in_at
  FROM program_events pe
  INNER JOIN program_student_relations sp ON sp.program_id = pe.program_id AND sp.is_deleted = 0
  INNER JOIN students s ON s.id = sp.student_id AND s.is_deleted = 0
  LEFT JOIN program_event_attendance a ON a.program_event_id = pe.id AND a.student_id = s.id
  WHERE pe.id = ? AND pe.is_deleted = 0
  ORDER BY s.first_name, s.last_name, s.id`;
module.exports = function staffEventAttendance(pool) {
  const router = express.Router({ mergeParams: true });
  router.use(auth, (req, res, next) => {
    if (req.user.role !== "staff" || !validId(req.user.id)) return res.status(403).json({ message: "Forbidden" });
    if (!validId(req.params.eventId)) return res.status(400).json({ message: "Invalid program event ID" });
    next();
  });
  // Staff attendance follows the all-program scope of the staff event list.
  const access = async (db, req) => {
    const [rows] = await db.execute(`SELECT pe.id FROM program_events pe
      INNER JOIN events e ON e.id = pe.event_id AND e.is_deleted = 0
      INNER JOIN programs p ON p.id = pe.program_id AND p.is_deleted = 0
      WHERE pe.id = ? AND pe.is_deleted = 0 LIMIT 1`, [Number(req.params.eventId)]);
    return rows.length > 0;
  };
  const failure = (res, err) => {
    console.error("Staff attendance failed:", err.code || err.message);
    res.status(500).json({ message: "Unable to save or load attendance. Please try again." });
  };
  router.get("/", async (req, res) => {
    try {
      if (!await access(pool, req)) return res.status(404).json({ message: "Event not found or no longer available." });
      const [rows] = await pool.execute(roster, [Number(req.params.eventId)]);
      res.json(rows);
    } catch (err) { failure(res, err); }
  });
  router.post("/", async (req, res) => {
    const input = req.body;
    if (!input || typeof input !== "object" || Array.isArray(input)) return res.status(400).json({ message: "JSON object required" });
    const all = input.all === "Present";
    if (all ? input.student_id !== undefined || input.status !== undefined : input.all !== undefined || !validId(input.student_id) || !["Present", "Absent", "Late"].includes(input.status)) {
      return res.status(400).json({ message: "Provide a student ID and valid status, or all: Present." });
    }
    let db;
    try {
      db = await pool.getConnection();
      await db.beginTransaction();
      if (!await access(db, req)) {
        await db.rollback();
        return res.status(404).json({ message: "Event not found or no longer available." });
      }
      const eventId = Number(req.params.eventId);
      const [students] = await db.execute(`SELECT DISTINCT s.id FROM program_events pe
        INNER JOIN program_student_relations sp ON sp.program_id = pe.program_id AND sp.is_deleted = 0
        INNER JOIN students s ON s.id = sp.student_id AND s.is_deleted = 0
        WHERE pe.id = ? AND pe.is_deleted = 0`, [eventId]);
      if (!all && !students.some(s => String(s.id) === String(input.student_id))) {
        await db.rollback();
        return res.status(400).json({ message: "Student is not assigned to this event's program." });
      }
      const selected = all ? students : students.filter(s => String(s.id) === String(input.student_id));
      const status = all ? "Present" : input.status;
      for (const student of selected) {
        await db.execute(`INSERT INTO program_event_attendance
          (program_event_id, student_id, status, checked_in_at, updated_by_staff_id, updated_at)
          VALUES (?, ?, ?, IF(? = 'Absent', NULL, UTC_TIMESTAMP()), ?, UTC_TIMESTAMP())
          ON DUPLICATE KEY UPDATE
          checked_in_at = IF(VALUES(status) = 'Absent', NULL, IF(status = VALUES(status), checked_in_at, VALUES(checked_in_at))),
          status = VALUES(status), updated_by_staff_id = VALUES(updated_by_staff_id), updated_at = UTC_TIMESTAMP()`,
          [eventId, student.id, status, status, req.user.id]);
      }
      const [rows] = await db.execute(roster, [eventId]);
      await db.commit();
      res.json(rows);
    } catch (err) {
      if (db) await db.rollback();
      failure(res, err);
    } finally { if (db) db.release(); }
  });
  return router;
};
