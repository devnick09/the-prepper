window.DEFAULT_INTERVALS = [1, 3, 7, 15, 30, 60];

window.DEFAULT_SYLLABUS = [
  {
    id: "exam_agta",
    name: "UPSSSC AGTA",
    category: "Agriculture Group C",
    subjects: [
      {
        id: "agta_agronomy",
        name: "Agronomy (Shasya Vigyan)",
        topics: [
          "Classification of Crops & Cropping Systems",
          "Tillage, Seedbed Preparation & Sowing Methods",
          "Water Management, Irrigation Scheduling & Drainage",
          "Weed Management & Herbicides Classification",
          "Cereal Crops: Rice, Wheat, Maize, Sorghum & Pearl Millet",
          "Pulse & Oilseed Crops: Chickpea, Pigeonpea, Mustard, Groundnut",
          "Cash & Fiber Crops: Sugarcane, Cotton, Jute, Potato",
          "Dryland Agriculture & Watershed Management"
        ]
      },
      {
        id: "agta_soil",
        name: "Soil Science & Agricultural Chemistry",
        topics: [
          "Soil Formation, Weathering & Soil Profile",
          "Soil Physical Properties: Texture, Structure, Density & Porosity",
          "Soil Colloids, Cation Exchange Capacity (CEC) & Soil pH",
          "Problematic Soils: Acidic, Saline & Alkaline Soil Reclamation",
          "Essential Plant Nutrients (Macro & Micro) & Deficiency Symptoms",
          "Manures, Bio-fertilizers & Chemical Fertilizers",
          "Soil Erosion & Conservation Practices"
        ]
      },
      {
        id: "agta_horticulture",
        name: "Horticulture",
        topics: [
          "Orchard Layout, Training, Pruning & Plant Propagation",
          "Tropical & Sub-tropical Fruits: Mango, Banana, Citrus, Guava, Papaya",
          "Temperate Fruits: Apple, Pear, Peach & Litchi",
          "Vegetable Crops: Solanaceous, Cole, Cucurbits & Root Crops",
          "Floriculture, Landscaping & Medicinal/Aromatic Plants",
          "Post-Harvest Management & Fruit/Vegetable Preservation"
        ]
      },
      {
        id: "agta_genetics",
        name: "Genetics & Plant Breeding",
        topics: [
          "Cell Division (Mitosis & Meiosis) & Chromosome Structure",
          "Mendelian Genetics, Gene Interactions & Linkage",
          "Mutation, Polyploidy & Cytoplasmic Inheritance",
          "Modes of Reproduction & Pollination Control Mechanisms",
          "Breeding Methods in Self & Cross Pollinated Crops",
          "Heterosis (Hybrid Vigour) & Inbreeding Depression"
        ]
      },
      {
        id: "agta_physiology",
        name: "Plant Physiology",
        topics: [
          "Diffusion, Osmosis, Water Potential & Absorption of Water",
          "Transpiration, Guttation & Stomatal Mechanism",
          "Photosynthesis: Light Reaction, C3, C4 & CAM Pathways",
          "Respiration: Glycolysis, Krebs Cycle & ETS",
          "Plant Growth Regulators (Auxins, Gibberellins, Cytokinins, ABA, Ethylene)",
          "Photoperiodism, Vernalization & Seed Dormancy"
        ]
      },
      {
        id: "agta_ah",
        name: "Animal Husbandry & Dairying",
        topics: [
          "Indigenous & Exotic Breeds of Cattle, Buffalo, Goat & Sheep",
          "Livestock Housing, Care & Management (Gestation, Estrous, Temp)",
          "Animal Nutrition, Ration Balancing & Fodder Preservation",
          "Common Livestock Diseases, Vaccination & Preventive Care",
          "Milk Composition, Clean Milk Production & Dairy Products",
          "Poultry Farming: Breeds, Housing & Disease Management"
        ]
      },
      {
        id: "agta_pathology",
        name: "Plant Pathology & Entomology",
        topics: [
          "Classification of Plant Pathogens (Fungi, Bacteria, Viruses, Nematodes)",
          "Major Diseases of Cereals, Pulses, Oilseeds & Fruits",
          "Fungicides, Bactericides & Integrated Disease Management (IDM)",
          "Insect Morphology, Metamorphosis & Beneficial Insects (Apiculture, Sericulture)",
          "Major Insect Pests of Field & Horticultural Crops",
          "Integrated Pest Management (IPM) & Pesticide Formulations"
        ]
      },
      {
        id: "agta_extension",
        name: "Agricultural Extension & Economics",
        topics: [
          "Principles & Philosophy of Agricultural Extension",
          "Extension Teaching Methods & Audio-Visual Aids",
          "Rural Development Programmes (ICAR, KVK, ATMA, NADP, PM-KISAN)",
          "Farm Management, Production Economics & Cost Concepts",
          "Agricultural Marketing, MSP, e-NAM & Cooperative Societies"
        ]
      },
      {
        id: "agta_seed_biotech",
        name: "Seed Science & Agricultural Biotechnology",
        topics: [
          "Classes of Seed (Nucleus, Breeder, Foundation, Certified) & Tag Colours",
          "Seed Certification, Seed Testing, Germination & Viability Tests",
          "Plant Tissue Culture & Micropropagation",
          "Recombinant DNA Technology, GM Crops & Molecular Markers"
        ]
      },
      {
        id: "agta_upgk",
        name: "UP Special General Knowledge",
        topics: [
          "UP Geography, Agro-Climatic Zones & River Systems",
          "UP Agriculture, Major Crops, ODOP & Irrigation Projects",
          "UP History, Art, Culture, Festivals & Folk Dances",
          "UP Polity, Administrative Structure, Census & State Schemes"
        ]
      },
      {
        id: "agta_computer",
        name: "Computer & Information Technology",
        topics: [
          "History, Generations & Architecture of Computers",
          "Hardware, Software, Operating Systems & Memory Units",
          "MS Office (Word, Excel, PowerPoint) & Shortcut Keys",
          "Internet, Networking, Cyber Security & e-Governance Apps"
        ]
      }
    ]
  },
  {
    id: "exam_cane",
    name: "UPSSSC Cane Supervisor",
    category: "Agriculture Group C",
    subjects: [
      {
        id: "cane_agronomy",
        name: "Sugarcane Agronomy & Crop Production",
        topics: [
          "Origin, Distribution & Economic Importance of Sugarcane",
          "Improved Sugarcane Varieties (Co, CoS, CoLk, CoJ Series)",
          "Planting Seasons (Autumn, Spring, Adsali) & Sett Treatment",
          "Trench, Ring-Pit & Paired-Row Planting Techniques",
          "Ratoon Management, Earthing Up, Tying & Propping",
          "Harvesting, Maturity Indices (Brix Reading) & Cane Quality"
        ]
      },
      {
        id: "cane_soil_water",
        name: "Soil, Nutrient & Water Management in Sugarcane",
        topics: [
          "Ideal Soil & Climatic Requirements for Sugarcane",
          "Integrated Nutrient Management (NPK, Bio-fertilizers, Pressmud)",
          "Critical Stages of Irrigation & Drip/Fertigation in Sugarcane",
          "Weed Control in Plant & Ratoon Sugarcane"
        ]
      },
      {
        id: "cane_protection",
        name: "Sugarcane Pests & Diseases",
        topics: [
          "Red Rot, Smut, Wilt & Grassy Shoot Disease (GSD)",
          "Pokkah Boeng & Ratoon Stunting Disease (RSD)",
          "Early Shoot Borer, Top Borer, Internode Borer & Gurdaspur Borer",
          "Pyrilla, Whitefly, Termites & Woolly Aphid Control"
        ]
      },
      {
        id: "cane_extension",
        name: "Extension, Cane Cooperatives & UP GK",
        topics: [
          "Cane Development Councils, Cooperative Societies & Sugarcane Act",
          "Communication Models & Farmer Training Methods",
          "UP Special GK, Rural Development & Agricultural Schemes"
        ]
      }
    ]
  },
  {
    id: "exam_ssc",
    name: "SSC (CGL / CHSL / Group B & C)",
    category: "Central Group B & C",
    subjects: [
      {
        id: "ssc_quant",
        name: "Quantitative Aptitude",
        topics: [
          "Percentage, Profit & Loss, Discount",
          "Ratio & Proportion, Partnership & Mixture/Alligation",
          "Simple Interest & Compound Interest",
          "Time & Work, Pipes & Cisterns",
          "Time, Speed & Distance, Boats & Streams",
          "Number System, HCF & LCM, Simplification",
          "Algebra, Trigonometry & Heights and Distances",
          "Geometry & Mensuration (2D & 3D)",
          "Data Interpretation (Tables, Pie, Bar & Line Graphs)"
        ]
      },
      {
        id: "ssc_reasoning",
        name: "General Intelligence & Reasoning",
        topics: [
          "Analogy, Classification & Number/Letter Series",
          "Coding-Decoding, Blood Relations & Direction Sense",
          "Syllogism, Venn Diagrams & Statement-Conclusions",
          "Seating Arrangement, Puzzles & Ranking",
          "Non-Verbal Reasoning: Mirror/Water Image, Paper Folding, Cubes & Dice"
        ]
      },
      {
        id: "ssc_english",
        name: "English Language & Comprehension",
        topics: [
          "Parts of Speech, Tenses & Subject-Verb Agreement",
          "Active-Passive Voice & Direct-Indirect Narration",
          "Error Spotting, Sentence Improvement & Fillers",
          "Synonyms, Antonyms, One-Word Substitution & Idioms/Phrases",
          "Cloze Test, Para Jumbles & Reading Comprehension"
        ]
      },
      {
        id: "ssc_gk",
        name: "General Awareness & Static GK",
        topics: [
          "Ancient, Medieval & Modern Indian History",
          "Indian Polity, Constitution, Articles & Amendments",
          "Indian & World Geography, Rivers, National Parks & Minerals",
          "Indian Economy, Budget, Five-Year Plans & Banking Terms",
          "General Science: Physics, Chemistry & Biology (NCERT Focus)",
          "Static GK: Classical Dances, Awards, Books, Sports & Current Affairs"
        ]
      }
    ]
  },
  {
    id: "exam_state_bc",
    name: "State Group B & C (UPSSSC Common)",
    category: "State Group B & C",
    subjects: [
      {
        id: "state_hindi",
        name: "Samanya Hindi",
        topics: [
          "Varnamala, Sandhi, Samas, Upsarg & Pratyay",
          "Tatsam-Tadbhav, Paryayvachi, Vilom & Anekarthi Shabd",
          "Vakyansh ke liye Ek Shabd, Muhavare & Lokoktiyan",
          "Vartani & Vakya Shuddhi, Ras, Chhand & Alankar",
          "Apathit Gadyansh & Patra Lekhan"
        ]
      },
      {
        id: "state_gs",
        name: "General Studies & Current Affairs",
        topics: [
          "Indian National Movement & Constitutional Framework",
          "Geography, Environment & Ecology",
          "General Science & Everyday Technology",
          "National & International Current Affairs & Government Schemes"
        ]
      }
    ]
  }
];
