CREATE TABLE IF NOT EXISTS program_event_attendance (
  program_event_id BIGINT UNSIGNED NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  status ENUM('Present','Absent','Late') NOT NULL,
  checked_in_at DATETIME NULL,
  updated_by_staff_id BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (program_event_id, student_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
