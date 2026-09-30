CREATE TABLE IF NOT EXISTS driver_routes (
route_id SERIAL PRIMARY KEY,
driver_id INT NOT NULL REFERENCES driver(driver_id) ON DELETE CASCADE,
waypoint_order JSONB NOT NULL,
geometry JSONB NOT NULL,
distance_meters FLOAT NOT NULL,
durations_seconds FLOAT NOT NULL,
updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
CONSTRAINT unique_driver_active_route UNIQUE (driver_id)
);