-- PREETISINGHARTS database (MySQL 8 / MariaDB 10.6+).
-- Run once with: npm run setup-db  (or paste into phpMyAdmin on Hostinger).

CREATE TABLE IF NOT EXISTS paintings (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  slug         VARCHAR(120)  NOT NULL UNIQUE,
  title        VARCHAR(200)  NOT NULL,
  subtitle     VARCHAR(300)  NOT NULL DEFAULT '',
  style        VARCHAR(40)   NOT NULL,            -- Madhubani, Gond, Pichwai, Contemporary
  medium       VARCHAR(200)  NOT NULL DEFAULT '',
  width_in     DECIMAL(5,1)  NOT NULL,
  height_in    DECIMAL(5,1)  NOT NULL,
  price_usd    INT           NOT NULL,
  description  TEXT          NOT NULL,
  story        TEXT          NOT NULL,
  inspiration  TEXT          NOT NULL,
  status       VARCHAR(12)   NOT NULL DEFAULT 'available',  -- available, sold, hidden
  featured     TINYINT(1)    NOT NULL DEFAULT 0,
  sort_order   INT           NOT NULL DEFAULT 0,
  created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET=utf8mb4;

-- The painting styles the owner can choose from (Admin → Styles).
CREATE TABLE IF NOT EXISTS styles (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(60)   NOT NULL UNIQUE,
  sort_order   INT           NOT NULL DEFAULT 0
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS photos (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  painting_id  INT           NOT NULL,
  file         VARCHAR(200)  NOT NULL,            -- file name inside public/uploads
  alt          VARCHAR(400)  NOT NULL DEFAULT '',
  width        INT           NOT NULL,
  height       INT           NOT NULL,
  sort_order   INT           NOT NULL DEFAULT 0,
  FOREIGN KEY (painting_id) REFERENCES paintings(id) ON DELETE CASCADE
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS enquiries (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  painting_id  INT           NULL,
  name         VARCHAR(120)  NOT NULL DEFAULT '',
  email        VARCHAR(200)  NOT NULL,
  phone        VARCHAR(40)   NOT NULL DEFAULT '',
  message      TEXT          NOT NULL,
  created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (painting_id) REFERENCES paintings(id) ON DELETE SET NULL
) DEFAULT CHARSET=utf8mb4;
