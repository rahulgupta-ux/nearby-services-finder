const state = {
  config: null,
  map: null,
  infoWindow: null,
  userLocation: null,
  userMarker: null,
  placeMarkers: [],
  directionsService: null,
  directionsRenderer: null,
  distanceMatrixService: null,
  places: [],
  activePlaceId: null
};

window.gm_authFailure = () => {
  updateStatus("Google Maps authentication failed. Check billing and make sure localhost is allowed in your API key restrictions.");
};

const placeTypeSelect = document.getElementById("placeType");
const travelModeSelect = document.getElementById("travelMode");
const findPlacesBtn = document.getElementById("findPlacesBtn");
const statusMessage = document.getElementById("statusMessage");
const resultsList = document.getElementById("resultsList");
const resultsTitle = document.getElementById("resultsTitle");
const resultsCount = document.getElementById("resultsCount");

findPlacesBtn.addEventListener("click", handleFindPlaces);

initializeApp().catch((error) => {
  console.error(error);
  updateStatus(getReadableError(error));
});

async function initializeApp() {
  updateStatus("Loading app configuration...");
  state.config = await fetchConfig();

  if (!state.config.apiKey) {
    updateStatus("Google Maps API key is missing. Add it to the .env file and refresh.");
    findPlacesBtn.disabled = true;
    return;
  }

  await loadGoogleMapsScript(state.config.apiKey, state.config.mapId);
  const { Map, InfoWindow } = await google.maps.importLibrary("maps");
  const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary("marker");
  const { Place, SearchNearbyRankPreference } = await google.maps.importLibrary("places");

  state.libraries = {
    AdvancedMarkerElement,
    PinElement,
    Place,
    SearchNearbyRankPreference
  };

  state.map = new Map(document.getElementById("map"), {
    center: { lat: 20.5937, lng: 78.9629 },
    zoom: 5,
    mapId: state.config.mapId || undefined,
    disableDefaultUI: true,
    zoomControl: true,
    fullscreenControl: true
  });

  state.infoWindow = new InfoWindow();
  state.directionsService = new google.maps.DirectionsService();
  state.directionsRenderer = new google.maps.DirectionsRenderer({
    map: state.map,
    suppressMarkers: true,
    polylineOptions: {
      strokeColor: "#0b5fff",
      strokeOpacity: 0.9,
      strokeWeight: 6
    }
  });
  state.distanceMatrixService = new google.maps.DistanceMatrixService();

  await detectUserLocation();
  updateStatus("Choose Hospital or ATM, then click Find nearby places.");
}

async function handleFindPlaces() {
  if (!state.map || !state.userLocation) {
    await detectUserLocation();
  }

  if (!state.userLocation) {
    updateStatus("Location is required. Please allow location access in your browser.");
    return;
  }

  findPlacesBtn.disabled = true;
  const selectedType = placeTypeSelect.value;
  const travelMode = travelModeSelect.value;
  resultsTitle.textContent = `Nearby ${getPlaceLabel(selectedType)}`;
  updateStatus(`Searching for nearby ${selectedType}s and calculating travel details...`);

  try {
    clearPlaces();

    const places = await searchNearbyPlaces(selectedType);
    if (!places.length) {
      renderEmptyState(`No ${selectedType}s were found near your current location.`);
      updateStatus(`No nearby ${selectedType}s found. Try again from a different location.`);
      resultsCount.textContent = "0 places";
      return;
    }

    const enrichedPlaces = await attachTravelInfo(places, travelMode);
    const rankedPlaces = enrichedPlaces.sort(comparePlaces);

    state.places = rankedPlaces;
    resultsCount.textContent = `${rankedPlaces.length} places`;
    renderPlaces(rankedPlaces);

    if (rankedPlaces[0]) {
      await focusOnPlace(rankedPlaces[0].id);
    }

    updateStatus(`Showing ${rankedPlaces.length} ${selectedType}s near your live location.`);
  } catch (error) {
    console.error(error);
    renderEmptyState("Something went wrong while searching. Verify billing, enabled APIs, and any localhost restrictions on your key.");
    updateStatus(getReadableError(error));
  } finally {
    findPlacesBtn.disabled = false;
  }
}

async function fetchConfig() {
  const response = await fetch("/api/config", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Failed to load config");
  }

  return response.json();
}

function loadGoogleMapsScript(apiKey, mapId) {
  return new Promise((resolve, reject) => {
    if (window.google?.maps) {
      resolve();
      return;
    }

    const bootstrap = document.createElement("script");
    const bootstrapConfig = {
      key: apiKey,
      v: "weekly"
    };

    if (mapId) {
      bootstrapConfig.mapIds = [mapId];
    }

    bootstrap.textContent = `
      (g=>{var h,a,k,p="The Google Maps JavaScript API",c="google",l="importLibrary",q="__ib__",m=document,b=window;
      b=b[c]||(b[c]={});var d=b.maps||(b.maps={}),r=new Set,e=new URLSearchParams,
      u=()=>h||(h=new Promise(async(f,n)=>{await(a=m.createElement("script"));
      e.set("libraries",[...r]+"");for(k in g)e.set(k.replace(/[A-Z]/g,t=>"_"+t[0].toLowerCase()),g[k]);
      e.set("callback",c+".maps."+q);a.src=\`https://maps.\${c}apis.com/maps/api/js?\`+e;
      d[q]=f;a.onerror=()=>n(new Error(p+" could not load."));
      a.nonce=m.querySelector("script[nonce]")?.nonce||"";m.head.append(a)}));
      d[l]?console.warn(p+" only loads once. Ignoring:",g):d[l]=(f,...n)=>r.add(f)&&u().then(()=>d[l](f,...n))
      })(${JSON.stringify(bootstrapConfig)});
    `;

    bootstrap.onerror = () => reject(new Error("Google Maps bootstrap loader failed."));
    document.head.appendChild(bootstrap);

    const waitForMaps = () => {
      if (window.google?.maps?.importLibrary) {
        resolve();
        return;
      }

      window.setTimeout(waitForMaps, 50);
    };

    waitForMaps();
  });
}

async function detectUserLocation() {
  updateStatus("Getting your live location...");

  if (!navigator.geolocation) {
    updateStatus("Geolocation is not supported in this browser.");
    return;
  }

  const position = await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 30000
    });
  }).catch((error) => {
    console.error(error);
    updateStatus("Location access was blocked or timed out. Please allow it and try again.");
    return null;
  });

  if (!position) {
    return;
  }

  state.userLocation = {
    lat: position.coords.latitude,
    lng: position.coords.longitude
  };

  const { AdvancedMarkerElement, PinElement } = state.libraries;

  if (state.userMarker) {
    state.userMarker.map = null;
  }

  const userPin = new PinElement({
    glyph: "You",
    glyphColor: "#ffffff",
    background: "#0b5fff",
    borderColor: "#08348f"
  });

  state.userMarker = new AdvancedMarkerElement({
    map: state.map,
    position: state.userLocation,
    title: "Your location",
    content: userPin.element
  });

  state.map.setCenter(state.userLocation);
  state.map.setZoom(14);
}

async function searchNearbyPlaces(selectedType) {
  const { Place, SearchNearbyRankPreference } = state.libraries;
  const request = {
    fields: [
      "id",
      "displayName",
      "formattedAddress",
      "location",
      "googleMapsURI"
    ],
    locationRestriction: {
      center: state.userLocation,
      radius: 6000
    },
    includedPrimaryTypes: [selectedType],
    maxResultCount: 12,
    rankPreference: SearchNearbyRankPreference.DISTANCE
  };

  const { places } = await Place.searchNearby(request);

  return (places || []).filter((place) => place.location).map((place, index) => ({
    id: place.id || `${selectedType}-${index}`,
    name: place.displayName,
    address: place.formattedAddress || "Address unavailable",
    location: {
      lat: place.location.lat(),
      lng: place.location.lng()
    },
    mapsUrl: place.googleMapsURI || ""
  }));
}

async function attachTravelInfo(places, travelMode) {
  const response = await state.distanceMatrixService.getDistanceMatrix({
    origins: [state.userLocation],
    destinations: places.map((place) => place.location),
    travelMode,
    unitSystem: google.maps.UnitSystem.METRIC
  });

  const elements = response.rows?.[0]?.elements || [];

  return places.map((place, index) => {
    const element = elements[index];
    const directDistanceKm = haversineDistance(state.userLocation, place.location);
    return {
      ...place,
      travelMode,
      routeDistanceText: element?.distance?.text || "N/A",
      routeDistanceValue: element?.distance?.value ?? Number.POSITIVE_INFINITY,
      durationText: element?.duration?.text || "Unavailable",
      durationValue: element?.duration?.value ?? Number.POSITIVE_INFINITY,
      directDistanceKm
    };
  });
}

function comparePlaces(a, b) {
  if (a.durationValue !== b.durationValue) {
    return a.durationValue - b.durationValue;
  }

  if (a.routeDistanceValue !== b.routeDistanceValue) {
    return a.routeDistanceValue - b.routeDistanceValue;
  }

  return a.directDistanceKm - b.directDistanceKm;
}

function renderPlaces(places) {
  clearMarkers();
  resultsList.innerHTML = "";

  const { AdvancedMarkerElement, PinElement } = state.libraries;

  places.forEach((place, index) => {
    const markerPin = new PinElement({
      glyph: String(index + 1),
      glyphColor: "#ffffff",
      background: "#0bb1d3",
      borderColor: "#08758b"
    });

    const marker = new AdvancedMarkerElement({
      map: state.map,
      position: place.location,
      title: place.name,
      content: markerPin.element
    });

    marker.addListener("gmp-click", () => {
      focusOnPlace(place.id).catch(console.error);
    });

    state.placeMarkers.push(marker);

    const article = document.createElement("article");
    article.className = "result-item";
    article.dataset.placeId = place.id;
    article.innerHTML = `
      <h3>${escapeHtml(place.name)}</h3>
      <div class="meta-row">
        <span class="pill">${escapeHtml(place.durationText)}</span>
        <span class="pill">${escapeHtml(place.routeDistanceText)}</span>
      </div>
      <p class="address">${escapeHtml(place.address)}</p>
      <div class="actions">
        <button class="route-btn" type="button">Show route</button>
        <span class="distance-note">${place.directDistanceKm.toFixed(1)} km away</span>
      </div>
    `;

    article.addEventListener("click", () => {
      focusOnPlace(place.id).catch(console.error);
    });
    article.querySelector(".route-btn").addEventListener("click", (event) => {
      event.stopPropagation();
      focusOnPlace(place.id).catch(console.error);
    });

    resultsList.appendChild(article);
  });
}

async function focusOnPlace(placeId) {
  const place = state.places.find((item) => item.id === placeId);
  if (!place) {
    return;
  }

  state.activePlaceId = placeId;
  setActiveResultCard(placeId);

  state.map.panTo(place.location);
  state.map.setZoom(15);

  state.infoWindow.setContent(`
    <div style="font-family: Outfit, sans-serif; min-width: 220px; color: #0b1b3a;">
      <strong style="font-size: 1rem;">${escapeHtml(place.name)}</strong>
      <p style="margin: 8px 0; color: #55719c;">${escapeHtml(place.address)}</p>
      <p style="margin: 8px 0 0;"><strong>Travel time:</strong> ${escapeHtml(place.durationText)}</p>
      <p style="margin: 4px 0 0;"><strong>Distance:</strong> ${escapeHtml(place.routeDistanceText)}</p>
    </div>
  `);

  const marker = state.placeMarkers[state.places.findIndex((item) => item.id === placeId)];
  if (marker) {
    state.infoWindow.open({
      anchor: marker,
      map: state.map
    });
  }

  const request = {
    origin: state.userLocation,
    destination: place.location,
    travelMode: travelModeSelect.value
  };

  if (travelModeSelect.value === "TRANSIT") {
    request.transitOptions = {
      departureTime: new Date()
    };
  }

  const route = await state.directionsService.route(request);
  state.directionsRenderer.setDirections(route);
}

function setActiveResultCard(placeId) {
  const cards = resultsList.querySelectorAll(".result-item");
  cards.forEach((card) => {
    card.classList.toggle("active", card.dataset.placeId === placeId);
  });
}

function clearPlaces() {
  state.places = [];
  state.activePlaceId = null;
  resultsList.innerHTML = "";
  clearMarkers();
  state.directionsRenderer?.set("directions", null);
}

function clearMarkers() {
  state.placeMarkers.forEach((marker) => {
    marker.map = null;
  });
  state.placeMarkers = [];
}

function renderEmptyState(message) {
  resultsList.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function updateStatus(message) {
  statusMessage.textContent = message;
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function getPlaceLabel(value) {
  if (value === "atm") {
    return "ATMs";
  }

  if (value === "hospital") {
    return "Hospitals";
  }

  return `${capitalize(value)}s`;
}

function haversineDistance(from, to) {
  const earthRadiusKm = 6371;
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  return 2 * earthRadiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getReadableError(error) {
  const message = error?.message || "";

  if (message.includes("could not load")) {
    return "Google Maps could not load. Check billing, internet access, and whether your API key allows http://localhost:3000.";
  }

  if (message.includes("ApiNotActivated")) {
    return "A required Google Maps service is not enabled. Turn on Maps JavaScript API, Places API, Directions API, and Distance Matrix API.";
  }

  if (message.includes("RefererNotAllowed")) {
    return "This API key is blocked for localhost. Add http://localhost:3000/* to the key's allowed referrers in Google Cloud.";
  }

  if (message.includes("REQUEST_DENIED")) {
    return "Google denied the request. Check key restrictions, billing, and enabled APIs in Google Cloud.";
  }

  if (message.includes("InvalidValueError")) {
    return "Google Maps rejected part of the map configuration. If you set a Map ID, make sure it is valid.";
  }

  return "Unable to start the app. Check your Google Maps setup, enabled APIs, billing, and localhost restrictions.";
}
