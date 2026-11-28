-- Metering & billing bounded context. Account holders are placeholders, never real identities.

CREATE TABLE IF NOT EXISTS tariffs (
  category ENUM('RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'PUBLIC') NOT NULL PRIMARY KEY,
  currency CHAR(3) NOT NULL,
  fixed_charge BIGINT NOT NULL,
  minimum_charge BIGINT NOT NULL,
  blocks JSON NOT NULL,
  effective_from DATE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reading_routes (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  zone_code VARCHAR(32) NOT NULL,
  label VARCHAR(80) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_points (
  id CHAR(36) NOT NULL PRIMARY KEY,
  account_no VARCHAR(20) NOT NULL,
  meter_no VARCHAR(20) NOT NULL,
  holder_label VARCHAR(64) NOT NULL,
  category ENUM('RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'PUBLIC') NOT NULL,
  route_code VARCHAR(32) NOT NULL,
  route_seq INT NOT NULL,
  dial_digits TINYINT UNSIGNED NOT NULL DEFAULT 5,
  credit_balance BIGINT NOT NULL DEFAULT 0,
  status ENUM('ACTIVE', 'DISCONNECTED') NOT NULL DEFAULT 'ACTIVE',
  UNIQUE KEY uq_sp_account (account_no),
  UNIQUE KEY uq_sp_meter (meter_no),
  KEY idx_sp_route (route_code, route_seq),
  CONSTRAINT fk_sp_route FOREIGN KEY (route_code) REFERENCES reading_routes (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS meter_readings (
  id CHAR(36) NOT NULL PRIMARY KEY,
  service_point_id CHAR(36) NOT NULL,
  period CHAR(7) NOT NULL,
  index_value INT UNSIGNED NOT NULL,
  consumption INT UNSIGNED NOT NULL,
  read_type ENUM('ACTUAL', 'ESTIMATED') NOT NULL,
  anomalies JSON NOT NULL,
  review_status ENUM('NOT_REQUIRED', 'PENDING', 'ACCEPTED', 'REREAD') NOT NULL,
  note VARCHAR(200) NULL,
  reader_id VARCHAR(64) NOT NULL,
  read_at DATETIME(3) NOT NULL,
  billed TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_reading_period (service_point_id, period),
  CONSTRAINT fk_reading_sp FOREIGN KEY (service_point_id) REFERENCES service_points (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bills (
  id CHAR(36) NOT NULL PRIMARY KEY,
  bill_no VARCHAR(24) NOT NULL,
  service_point_id CHAR(36) NOT NULL,
  period CHAR(7) NOT NULL,
  reading_id CHAR(36) NOT NULL,
  consumption INT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL,
  line_items JSON NOT NULL,
  current_charges BIGINT NOT NULL,
  arrears BIGINT NOT NULL,
  amount_paid BIGINT NOT NULL DEFAULT 0,
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  -- CARRIED = balance rolled into the next bill as arrears
  bill_status ENUM('OPEN', 'PARTIAL', 'PAID', 'CARRIED') NOT NULL DEFAULT 'OPEN',
  UNIQUE KEY uq_bill_no (bill_no),
  UNIQUE KEY uq_bill_period (service_point_id, period),
  CONSTRAINT fk_bill_sp FOREIGN KEY (service_point_id) REFERENCES service_points (id),
  CONSTRAINT fk_bill_reading FOREIGN KEY (reading_id) REFERENCES meter_readings (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  service_point_id CHAR(36) NOT NULL,
  amount BIGINT NOT NULL,
  currency CHAR(3) NOT NULL,
  channel ENUM('CASH', 'BANK', 'MOBILE_MONEY') NOT NULL,
  receipt_ref VARCHAR(32) NULL,
  allocations JSON NOT NULL,
  received_at DATETIME(3) NOT NULL,
  cashier_id VARCHAR(64) NOT NULL,
  CONSTRAINT fk_payment_sp FOREIGN KEY (service_point_id) REFERENCES service_points (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
