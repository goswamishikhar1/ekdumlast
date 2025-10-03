document.addEventListener('DOMContentLoaded', function() {
    const symptomSearch = document.getElementById('symptomSearch');
    const symptomsDropdown = document.getElementById('symptomsDropdown');
    const selectedSymptomsList = document.getElementById('selectedSymptoms');
    const predictionForm = document.getElementById('predictionForm');
    const resultsDiv = document.getElementById('results');
    const resultsSection = document.getElementById('resultsSection');
    const predictionSection = document.getElementById('predictionSection');

	// API URL with query param override (?api=https://your-api)
	const DEFAULT_API_URL = 'https://health-detective-api.onrender.com';
	const params = new URLSearchParams(window.location.search);
	const apiOverride = params.get('api');
	const API_URL = (apiOverride && apiOverride.trim()) || DEFAULT_API_URL;  // Backend server URL

	let allSymptoms = [];
	let selectedSymptoms = new Set();

	// Load local diseases data from diseases.json or diseases.js
	async function loadLocalDiseasesData() {
		// Try JSON file first
		try {
			const localRes = await fetchWithTimeout('diseases.json', { headers: { 'Accept': 'application/json' } }, 8000);
			if (localRes.ok) {
				return await localRes.json();
			}
		} catch (_) { /* ignore and try JS fallback */ }
		// Try global variable from diseases.js
		if (typeof diseaseData === 'object' && diseaseData) {
			return diseaseData;
		}
		throw new Error('No local diseases dataset available');
	}

	// Simple offline prediction based on symptom overlap
	function predictOfflineFromDataset(inputSymptomsArray, datasetObject) {
		const inputSet = new Set(inputSymptomsArray.map(s => String(s).toLowerCase().trim()));
		const predictions = [];
		for (const [name, entry] of Object.entries(datasetObject)) {
			const diseaseSymptoms = (entry.symptoms || []).map(s => String(s).toLowerCase().trim());
			const diseaseSet = new Set(diseaseSymptoms);
			let matches = 0;
			for (const s of inputSet) if (diseaseSet.has(s)) matches++;
			if (matches > 0) {
				const matchPct = (matches / Math.max(1, inputSet.size)) * 100;
				predictions.push({
					disease: name,
					description: entry.description || '',
					precautions: entry.precautions || [],
					medications: entry.medications || [],
					match_percentage: matchPct
				});
			}
		}
		predictions.sort((a, b) => b.match_percentage - a.match_percentage);
		return predictions;
	}

	// Fetch with timeout and optional single retry
	async function fetchWithTimeout(resource, options = {}, timeoutMs = 15000) {
		const controller = new AbortController();
		const id = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await fetch(resource, { ...options, signal: controller.signal });
			return response;
		} finally {
			clearTimeout(id);
		}
	}

	async function fetchJsonWithRetry(url, options = {}, { timeoutMs = 15000, retries = 1, retryDelayMs = 1200 } = {}) {
		let lastError = null;
		for (let attempt = 0; attempt <= retries; attempt++) {
			try {
				const res = await fetchWithTimeout(url, options, timeoutMs);
				if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
				return await res.json();
			} catch (err) {
				lastError = err;
				if (attempt < retries) {
					await new Promise(r => setTimeout(r, retryDelayMs));
					continue;
				}
			}
		}
		throw lastError || new Error('Failed to fetch');
	}

	// Load all unique symptoms from the backend (with retry + local fallback)
	async function loadSymptoms() {
		try {
			console.log('Fetching symptoms from:', `${API_URL}/diseases`);
			resultsDiv.innerHTML = '<div class="alert alert-info">Loading symptoms...</div>';
			const data = await fetchJsonWithRetry(`${API_URL}/diseases`, {
				method: 'GET',
				headers: {
					'Accept': 'application/json',
					'Content-Type': 'application/json'
				}
			}, { timeoutMs: 15000, retries: 1 });
			console.log('Received data:', data);
			if (data.diseases && Array.isArray(data.diseases)) {
				allSymptoms = [...new Set(data.diseases.flatMap(disease => disease.symptoms))].sort();
				console.log('Extracted symptoms:', allSymptoms.length);
				updateSymptomsDropdown();
				resultsDiv.innerHTML = '<div class="alert alert-success">Symptoms loaded successfully!</div>';
				return;
			}
			throw new Error('Invalid data format received from API');
		} catch (error) {
			console.warn('Remote API failed, attempting local fallback diseases.json', error);
			try {
				const localRes = await fetchWithTimeout('diseases.json', { headers: { 'Accept': 'application/json' } }, 8000);
				if (!localRes.ok) throw new Error(`Local fallback HTTP error ${localRes.status}`);
				const localData = await localRes.json();
				// Local file is an object keyed by disease name → collect symptoms
				const localSymptoms = Object.values(localData).flatMap(entry => entry.symptoms || []);
				allSymptoms = [...new Set(localSymptoms)].sort();
				if (allSymptoms.length > 0) {
					updateSymptomsDropdown();
					resultsDiv.innerHTML = '<div class="alert alert-warning">Using local fallback data (offline mode).</div>';
					return;
				}
				throw new Error('Local fallback returned no symptoms');
			} catch (fallbackError) {
				// Final-tier fallback: use diseases.js if present
				try {
					if (typeof diseaseData === 'object' && diseaseData) {
						const jsSymptoms = Object.values(diseaseData).flatMap(entry => entry.symptoms || []);
						allSymptoms = [...new Set(jsSymptoms)].sort();
						if (allSymptoms.length > 0) {
							updateSymptomsDropdown();
							resultsDiv.innerHTML = '<div class="alert alert-warning">Using inline diseases.js fallback.</div>';
							return;
						}
					}
				} catch (_) { /* ignore */ }
				console.error('Error loading symptoms (remote and local failed):', fallbackError);
				const corsHint = 'If you see a CORS error, enable CORS on the backend for this origin.';
				const coldStartHint = 'If hosted on Render, open the root URL to wake the service and retry.';
				resultsDiv.innerHTML = `
					<div class="alert alert-danger" role="alert">
						Error loading symptoms: ${error.message}.
						<br>API URL: ${API_URL}/diseases
						<br>${corsHint}
						<br>${coldStartHint}
					</div>
				`;
			}
		}
	}

    // Function to update the symptoms dropdown based on search
    function updateSymptomsDropdown() {
        const searchTerm = symptomSearch.value.toLowerCase();
        const filteredSymptoms = allSymptoms.filter(symptom => 
            symptom.includes(searchTerm)
        );

        // Show suggestions if user is typing and there are matches
        if (searchTerm.length > 0 && filteredSymptoms.length > 0) {
            showSymptomSuggestions(filteredSymptoms.slice(0, 8)); // Show top 8 suggestions
        } else {
            hideSymptomSuggestions();
        }

        symptomsDropdown.innerHTML = filteredSymptoms.map(symptom => `
            <li>
                <a class="dropdown-item ${selectedSymptoms.has(symptom) ? 'active' : ''}" href="#" data-symptom="${symptom}">
                    ${symptom}
                </a>
            </li>
        `).join('');

        // Add event listeners to dropdown items
        symptomsDropdown.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation(); // Prevent dropdown from closing
                const symptom = this.dataset.symptom;
                if (this.classList.contains('active')) {
                    selectedSymptoms.delete(symptom);
                    this.classList.remove('active');
                } else {
                    selectedSymptoms.add(symptom);
                    this.classList.add('active');
                }
                updateSelectedSymptoms();
                // Keep dropdown open by preventing Bootstrap from closing it
                const dropdown = document.querySelector('[data-bs-toggle="dropdown"]');
                if (dropdown) {
                    dropdown.setAttribute('aria-expanded', 'true');
                }
            });
        });
    }

    // Function to update the selected symptoms list
    function updateSelectedSymptoms() {
        selectedSymptomsList.innerHTML = Array.from(selectedSymptoms).map(symptom => `
            <span class="badge bg-primary me-2 mb-2">
                ${symptom}
                <button type="button" class="btn-close btn-close-white ms-2" aria-label="Remove" data-symptom="${symptom}"></button>
            </span>
        `).join('');

        // Add event listeners to remove buttons
        selectedSymptomsList.querySelectorAll('.btn-close').forEach(button => {
            button.addEventListener('click', function() {
                const symptom = this.dataset.symptom;
                selectedSymptoms.delete(symptom);
                updateSelectedSymptoms();
                updateSymptomsDropdown();
            });
        });
    }

    // Event listener for symptom search input
    symptomSearch.addEventListener('input', updateSymptomsDropdown);

    // Prevent dropdown from closing when clicking inside the dropdown menu
    symptomsDropdown.addEventListener('click', function(e) {
        e.stopPropagation();
    });

    // Show symptom suggestions as user types
    function showSymptomSuggestions(suggestions) {
        // Create suggestions container if it doesn't exist
        let suggestionsContainer = document.getElementById('symptomSuggestions');
        if (!suggestionsContainer) {
            suggestionsContainer = document.createElement('div');
            suggestionsContainer.id = 'symptomSuggestions';
            suggestionsContainer.className = 'symptom-suggestions';
            suggestionsContainer.style.cssText = `
                position: absolute;
                top: 100%;
                left: 0;
                right: 0;
                background: #181818;
                border: 1px solid #ef4444;
                border-radius: 8px;
                max-height: 200px;
                overflow-y: auto;
                z-index: 1000;
                display: none;
            `;
            document.querySelector('.input-group').style.position = 'relative';
            document.querySelector('.input-group').appendChild(suggestionsContainer);
        }

        suggestionsContainer.innerHTML = suggestions.map(symptom => `
            <div class="suggestion-item ${selectedSymptoms.has(symptom) ? 'selected' : ''}" 
                 data-symptom="${symptom}" 
                 style="padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #333; color: #fff; transition: background 0.2s;"
                 onmouseover="this.style.background='#dc2626'" 
                 onmouseout="this.style.background='transparent'">
                ${symptom}
            </div>
        `).join('');

        // Add click handlers to suggestions
        suggestionsContainer.querySelectorAll('.suggestion-item').forEach(item => {
            item.addEventListener('click', function() {
                const symptom = this.dataset.symptom;
                if (selectedSymptoms.has(symptom)) {
                    selectedSymptoms.delete(symptom);
                } else {
                    selectedSymptoms.add(symptom);
                }
                updateSelectedSymptoms();
                updateSymptomsDropdown();
                symptomSearch.value = ''; // Clear search after selection
                hideSymptomSuggestions();
            });
        });

        suggestionsContainer.style.display = 'block';
    }

    // Hide symptom suggestions
    function hideSymptomSuggestions() {
        const suggestionsContainer = document.getElementById('symptomSuggestions');
        if (suggestionsContainer) {
            suggestionsContainer.style.display = 'none';
        }
    }

    // Add event listener for Enter key press
    symptomSearch.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            const searchTerm = this.value.trim().toLowerCase();
            if (searchTerm) {
                // Find the exact match or first partial match
                const matchingSymptom = allSymptoms.find(symptom => 
                    symptom.toLowerCase() === searchTerm || 
                    symptom.toLowerCase().includes(searchTerm)
                );
                
                if (matchingSymptom) {
                    if (!selectedSymptoms.has(matchingSymptom)) {
                        selectedSymptoms.add(matchingSymptom);
                        updateSelectedSymptoms();
                        updateSymptomsDropdown();
                    }
                    this.value = ''; // Clear the search input
                    hideSymptomSuggestions();
                }
            }
        }
    });

    // Hide suggestions when clicking outside
    document.addEventListener('click', function(e) {
        if (!e.target.closest('.input-group')) {
            hideSymptomSuggestions();
        }
    });

    // Handle Escape key to hide suggestions
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            hideSymptomSuggestions();
            symptomSearch.blur();
        }
    });

    // Event listener for form submission
    predictionForm.addEventListener('submit', async function(e) {
        e.preventDefault();
        
        if (selectedSymptoms.size === 0) {
            resultsDiv.innerHTML = `
                <div class="alert alert-warning" role="alert">
                    Please select at least one symptom
                </div>
            `;
            showResultsSection();
            return;
        }

        // Show results section and loading state
        showResultsSection();
        resultsDiv.innerHTML = '<div class="alert alert-info">Analyzing symptoms and predicting diseases...</div>';

		try {
			console.log('Sending symptoms:', Array.from(selectedSymptoms));
			const data = await fetchJsonWithRetry(`${API_URL}/predict`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Accept': 'application/json'
				},
				body: JSON.stringify({
					symptoms: Array.from(selectedSymptoms)
				})
			}, { timeoutMs: 20000, retries: 1 });
			console.log('Received prediction:', data);
			displayResults(data.predictions);
		} catch (error) {
            console.error('Error:', error);
			// Attempt offline prediction fallback
			try {
				const dataset = await loadLocalDiseasesData();
				const predictions = predictOfflineFromDataset(Array.from(selectedSymptoms), dataset);
				if (predictions.length > 0) {
					resultsDiv.innerHTML = '<div class="alert alert-warning">Using offline prediction (local data).</div>';
					displayResults(predictions);
					return;
				}
			} catch (_) { /* ignore and show main error */ }
			resultsDiv.innerHTML = `
				<div class="alert alert-danger" role="alert">
					Error: ${error.message}. Please make sure the backend server is running.
					<br>You can override API via ?api=https://your-api.example.com
				</div>
			`;
			// Keep results section visible to show error
        }
    });

    // Function to check if disease is severe
    function isSevereDisease(diseaseName, matchPercentage) {
        const severeDiseases = [
            'heart attack', 'stroke', 'sepsis', 'meningitis', 'pneumonia', 
            'tuberculosis', 'cancer', 'diabetes', 'hypertension', 'asthma',
            'epilepsy', 'kidney failure', 'liver failure', 'malaria', 'dengue'
        ];
        
        const diseaseLower = diseaseName.toLowerCase();
        const isSevere = severeDiseases.some(severe => diseaseLower.includes(severe)) || matchPercentage > 80;
        
        return isSevere;
    }

    // Function to show emergency modal
    function showEmergencyModal() {
        const modal = document.getElementById('emergencyModal');
        modal.style.display = 'flex';
        // Prevent body scroll when modal is open
        document.body.style.overflow = 'hidden';
        
        // Add click outside to close (but with confirmation)
        modal.addEventListener('click', function(e) {
            if (e.target === modal) {
                if (confirm('Are you sure you want to close this emergency alert? This may be a serious condition.')) {
                    closeEmergencyModal();
                }
            }
        });
    }

    // Function to close emergency modal
    window.closeEmergencyModal = function() {
        const modal = document.getElementById('emergencyModal');
        modal.style.display = 'none';
        // Restore body scroll
        document.body.style.overflow = 'auto';
    }

    // Function to find nearby hospitals
    window.findNearbyHospitals = function() {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                function(position) {
                    const lat = position.coords.latitude;
                    const lng = position.coords.longitude;
                    window.open(`https://www.google.com/maps/search/hospital/@${lat},${lng},15z`, '_blank');
                },
                function(error) {
                    window.open('https://www.google.com/maps/search/hospital', '_blank');
                }
            );
        } else {
            window.open('https://www.google.com/maps/search/hospital', '_blank');
        }
    }

    // Function to call emergency services (global access)
    window.callEmergencyServices = function() {
        // Try to get user's location for nearby hospitals
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                function(position) {
                    const lat = position.coords.latitude;
                    const lng = position.coords.longitude;
                    // Open Google Maps with nearby hospitals
                    window.open(`https://www.google.com/maps/search/hospital/@${lat},${lng},15z`, '_blank');
                },
                function(error) {
                    // Fallback: open general hospital search
                    window.open('https://www.google.com/maps/search/hospital', '_blank');
                }
            );
        } else {
            // Fallback: open general hospital search
            window.open('https://www.google.com/maps/search/hospital', '_blank');
        }
        
        // Also try to initiate phone call (works on mobile devices)
        const phoneNumber = '108'; // Emergency number in India
        window.location.href = `tel:${phoneNumber}`;
    }

    // Function to display results
    function displayResults(predictions) {
        if (!predictions || predictions.length === 0) {
            resultsDiv.innerHTML = `
                <div class="alert alert-info" role="alert">
                    No matching diseases found. Please try different symptoms.
                </div>
            `;
            return;
        }

        // Check if any disease is severe
        const hasSevereDisease = predictions.some(pred => isSevereDisease(pred.disease, pred.match_percentage));
        
        // Show emergency modal if severe disease detected
        if (hasSevereDisease) {
            showEmergencyModal();
        }

        resultsDiv.innerHTML = predictions.map(prediction => `
            <div class="card mb-3">
                <div class="card-header">
                    <h5 class="mb-0">${prediction.disease}</h5>
                    <small class="text-muted">Match: ${prediction.match_percentage.toFixed(1)}%</small>
                </div>
                <div class="card-body">
                    <h6>Description:</h6>
                    <p class="card-text">${prediction.description}</p>
                    <h6>Precautions:</h6>
                    <ul>
                        ${prediction.precautions.map(precaution => `<li>${precaution}</li>`).join('')}
                    </ul>
                    <h6>Medications:</h6>
                    <ul>
                        ${prediction.medications.map(medication => `<li>${medication}</li>`).join('')}
                    </ul>
                </div>
            </div>
        `).join('');
    }

    // Function to hide results section and make prediction form full width
    function hideResultsSection() {
        resultsSection.style.display = 'none';
        predictionSection.className = 'col-12'; // Full width
    }

    // Function to show results section and make prediction form half width
    function showResultsSection() {
        resultsSection.style.display = 'block';
        predictionSection.className = 'col-12 col-md-6'; // Half width on medium+ screens
    }

    // Initialize the application
    loadSymptoms();
    
    // Hide results section on page load
    hideResultsSection();
}); 