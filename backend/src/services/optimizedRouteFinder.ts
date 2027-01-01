import { ApiError } from "../utilities/ApiError.util.js";

type Coordinates = {
  longitude: number;
  latitude: number;
};

type OptimizedRouteResult = {
  waypointOrder: number[];
  geometry: object;
  durationSeconds: number;
  distanceMeters: number;
};

export const getOptimizedDriverRoute = async (
  driverLocation: Coordinates,
  stgCoordinates: Coordinates[],
  managerLocation: Coordinates,
): Promise<OptimizedRouteResult> => {
  const allCoordinates = [driverLocation, ...stgCoordinates, managerLocation];

  const formattedCoordinates = allCoordinates
    .map((coord) => `${coord.longitude},${coord.latitude}`)
    .join(";");

  const url = `${process.env.OSRM_BASE_URL || "https://router.project-osrm.org"}/trip/v1/driving/${formattedCoordinates}?source=first&destination=last&roundtrip=false&geometries=geojson&overview=full`;

  try {
    const response = await fetch(url);

    if (!response.ok) {
      throw new ApiError(
        response.status,
        `Route optimization failed: ${response.statusText}`,
      );
    }

    const data = (await response.json()) as {
      code?: string;
      message?: string;
      trips?: Array<{
        geometry?: object;
        duration?: number;
        distance?: number;
      }>;
      waypoints?: Array<{
        waypoint_index?: number;
        trips_index?: number;
      }>;
    };

    if (data.code !== "Ok" || !data.trips?.[0]) {
      throw new ApiError(400, data.message ?? "Route optimization failed");
    }

    const trip = data.trips[0];
    const waypoints = data.waypoints ?? [];

    const waypointOrder = waypoints.map((wp) => wp.waypoint_index ?? 0);

    return {
      waypointOrder,
      geometry: trip.geometry ?? {},
      durationSeconds: trip.duration ?? 0,
      distanceMeters: trip.distance ?? 0,
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      500,
      error instanceof Error ? error.message : "Failed to optimize driver route",
    );
  }
};